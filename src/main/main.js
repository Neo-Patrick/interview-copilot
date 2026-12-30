const { app, BrowserWindow, desktopCapturer, ipcMain, globalShortcut, screen, Menu, dialog, shell, session: electronSession } = require('electron');
const path = require('path');
const fs = require('fs');

const config = require('./config');
const { KB } = require('./kb');
const { AsrEngine } = require('./asr');
const { SpeakerTracker } = require('./speaker');
const { dedupeAsrText, applyAsrFixes } = require('./asr-text');
const { looksLikeQuestion } = require('./question-detect');
const { QA } = require('./qa');
const { Session, sessionToMarkdown, listHistorySessions, readHistorySession } = require('./sessions');
const { SceneStore, sceneCounts, snapshotScene, effectiveItems } = require('./scenes');
const { PinnedStore } = require('./pinned');
const { CloudAsr } = require('./asr-cloud');

const ROOT = config.ROOT;
const cfg = config.load();

const LOG_FILE = path.join(ROOT, 'tmp', 'main.log');
function dlog(...args) {
  const line = `[${new Date().toISOString()}] ` + args.map((a) => (typeof a === 'string' ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })())).join(' ');
  try { fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true }); fs.appendFileSync(LOG_FILE, line + '\n'); } catch {}
  console.log(line);
}

let win = null;
const DEV_FEED = !!process.env.CP_FEED_WAV;
let started = DEV_FEED;    // 面试是否已开始（准备页为 false；联调 WAV 模式自动开始）
let paused = !DEV_FEED;    // 未开始/暂停时不处理音频、不连接云端
let warmReady = false;
let warmStarted = false;
let warmError = '';
let asrErrLogged = false;

let session = null;
let kb = null;
let qa = null;
let sceneStore = null;
let pinnedStore = null;
let asr = null;
let micAsr = null;
let micErrLogged = false;
let speakerTracker = null;
let lastAuto = { text: '', at: 0 };
let cloudAsr = null;
let cloudUsable = false;
let cloudReady = false;
let cloudActive = false;
let cloudSuppressUntilSpeech = false;
let cloudDetail = '';
let localSpeechActive = false;
let lastLocalSpeaker = { label: null, sim: null, at: 0 };
let lastFinalGuard = { norm: '', at: 0 };
let engineNotifyKey = '';
let pendingLocalFinal = null;
let cloudIgnoreFinalUntil = 0;
let cloudLocalSuppressUntil = 0;
let lastCloudActivityAt = 0;

function send(ch, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(ch, payload);
}

function activeSceneProfile() {
  if (!sceneStore) return null;
  try { return sceneStore.getActiveProfile(); } catch { return null; }
}

function pinnedPayload() {
  const ids = pinnedStore ? pinnedStore.list() : [];
  const activeProfile = activeSceneProfile();
  const active = effectiveItems(kb ? kb.items : [], activeProfile);
  const byId = new Map(active.map((it) => [it.id, it]));
  const items = ids.map((id) => byId.get(id)).filter(Boolean).map((it) => ({
    id: it.id,
    question: it.question || '',
    type: it.type || 'fixed',
  }));
  return { ok: true, ids, items };
}

function sceneStatePayload() {
  const active = activeSceneProfile();
  const profiles = sceneStore ? sceneStore.list() : [];
  const stats = {};
  for (const profile of profiles) stats[profile.id] = sceneCounts(kb ? kb.items : [], profile);
  return {
    profiles,
    activeProfileId: active ? active.id : null,
    activeProfile: active,
    locked: started,
    counts: sceneCounts(kb ? kb.items : [], active),
    stats,
  };
}

function normalizeAsrText(raw) {
  return applyAsrFixes(dedupeAsrText(raw));
}

function notifyEngine(detail) {
  if (typeof detail === 'string') cloudDetail = detail;
  const mode = cloudActive ? 'cloud' : 'local';
  const key = mode + '|' + cloudUsable + '|' + cloudDetail;
  if (key === engineNotifyKey) return;
  engineNotifyKey = key;
  const label = cloudActive ? '云端' : (cloudUsable ? '本地兜底' : '本地');
  dlog('[asr:engine]', label, cloudDetail ? '(' + cloudDetail + ')' : '', 'ready=' + cloudReady);
  send('asr:engine', { mode, cloudEnabled: cloudUsable, detail: cloudDetail });
}

function loadCloudContextText(cc) {
  try {
    if (!cc || !cc.contextFile) return '';
    const p = path.isAbsolute(cc.contextFile) ? cc.contextFile : path.join(ROOT, cc.contextFile);
    return fs.readFileSync(p, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.replace(/#.*$/, '').trim())
      .filter(Boolean)
      .join('，')
      .slice(0, 400);
  } catch { return ''; }
}

function handleInterviewerFinal(rawText, opts) {
  opts = opts || {};
  const source = opts.source || 'local';
  const cleaned = opts.cleaned !== undefined ? opts.cleaned : normalizeAsrText(rawText);
  if (!cleaned || !session) return false;
  const norm = cleaned.replace(/\s+/g, '');
  if (norm && lastFinalGuard.norm === norm && Date.now() - lastFinalGuard.at < 4000) {
    dlog('[asr] skip duplicate final(' + source + '):', cleaned);
    return false;
  }
  lastFinalGuard = { norm, at: Date.now() };
  let spk = opts.speaker || null;
  let spkSim = opts.spkSim != null ? opts.spkSim : null;
  if (!spk && source === 'cloud' && lastLocalSpeaker.label && Date.now() - lastLocalSpeaker.at < 60000) {
    spk = lastLocalSpeaker.label;
    spkSim = lastLocalSpeaker.sim;
  }
  if (source === 'cloud') {
    dlog('[asr:cloud] final:', rawText, cleaned !== rawText ? ('=> ' + cleaned) : '', spk ? ('| 说话人' + spk + (spkSim != null ? ' sim=' + spkSim.toFixed(2) : '')) : '');
  }
  send('asr:final', { text: cleaned, speaker: spk, role: 'interviewer' });
  session.addUtterance(cleaned, spk, 'interviewer');
  qa.addTranscript(cleaned, 'interviewer');
  if ((looksLikeQuestion(rawText) || looksLikeQuestion(cleaned)) && !isRecentDup(cleaned)) {
    dlog('[qa] auto-question:', cleaned);
    qa.ask(cleaned, 'auto');
  } else {
    send('asr:no-question', { text: cleaned });
  }
  return true;
}

function maybeActivateCloud(reason, opts) {
  if (!cloudReady || cloudActive) return;
  if (localSpeechActive) return;
  cloudActive = true;
  cloudIgnoreFinalUntil = 0;
  cloudLocalSuppressUntil = 0;
  lastCloudActivityAt = Date.now();
  cloudSuppressUntilSpeech = !!(opts && opts.suppress);
  dlog('[asr:cloud] active primary (reason=' + reason + (cloudSuppressUntilSpeech ? ', suppress until next speech' : '') + '); local standby');
  notifyEngine('云端识别中');
}

function emitLocalFallbackFinal(p, tag) {
  if (!p || p.emitted) return;
  p.emitted = true;
  if (p.timer) { clearTimeout(p.timer); p.timer = null; }
  dlog('[asr] final(本地兜底' + (tag ? ':' + tag : '') + ')[' + (p.src || 'stream') + ']:', p.rawFinal, p.cleaned !== p.rawFinal ? ('=> ' + p.cleaned) : '', p.rmsStr || '', p.speaker ? ('| 说话人' + p.speaker + (p.spkSim != null ? ' sim=' + p.spkSim.toFixed(2) : '')) : '');
  handleInterviewerFinal(p.rawFinal, { source: 'local', cleaned: p.cleaned, speaker: p.speaker, spkSim: p.spkSim });
}

function clearPendingLocalFinal(reason) {
  if (!pendingLocalFinal) return;
  const p = pendingLocalFinal;
  pendingLocalFinal = null;
  if (p.timer) { clearTimeout(p.timer); p.timer = null; }
  if (!p.emitted) dlog('[asr:cloud] cloud final arrived; drop held local final (' + (reason || '') + '):', p.cleaned.slice(0, 60));
}

function flushPendingLocalFinal(reason) {
  if (!pendingLocalFinal) return;
  const p = pendingLocalFinal;
  pendingLocalFinal = null;
  if (p.timer) { clearTimeout(p.timer); p.timer = null; }
  if (p.emitted) return;
  cloudIgnoreFinalUntil = Date.now() + 2500;
  emitLocalFallbackFinal(p, reason || 'flush');
}

function checkPendingLocalFallback() {
  const p = pendingLocalFinal;
  if (!p || p.emitted) return;
  const now = Date.now();
  const rawDelay = cfg.asr && cfg.asr.cloud ? cfg.asr.cloud.localFallbackDelayMs : 2500;
  const delay = Number(rawDelay) > 0 ? Number(rawDelay) : 2500;
  const rawGrace = cfg.asr && cfg.asr.cloud ? cfg.asr.cloud.cloudActivityGraceMs : 2500;
  const grace = Number(rawGrace) > 0 ? Number(rawGrace) : 2500;
  const age = now - (p.startedAt || now);
  const quiet = now - lastCloudActivityAt;
  if (cloudActive && quiet < grace && age < 12000) {
    const wait = Math.max(200, Math.min(1000, grace - quiet + 100));
    p.timer = setTimeout(checkPendingLocalFallback, wait);
    return;
  }
  if (cloudActive && age < delay) {
    p.timer = setTimeout(checkPendingLocalFallback, Math.max(100, delay - age));
    return;
  }
  pendingLocalFinal = null;
  p.timer = null;
  cloudIgnoreFinalUntil = Date.now() + 2500;
  emitLocalFallbackFinal(p, 'cloud silent ' + age + 'ms');
}

function scheduleLocalFallback(p) {
  if (pendingLocalFinal) flushPendingLocalFinal('superseded');
  const rawDelay = cfg.asr && cfg.asr.cloud ? cfg.asr.cloud.localFallbackDelayMs : 2500;
  const ms = Number(rawDelay) > 0 ? Number(rawDelay) : 2500;
  p.emitted = false;
  p.startedAt = Date.now();
  p.timer = setTimeout(checkPendingLocalFallback, ms);
  pendingLocalFinal = p;
}

function setupCloudAsr() {
  const cc = cfg.asr.cloud || {};
  cloudUsable = !!(cc.enabled && String(cc.apiKey || '').trim());
  const contextText = loadCloudContextText(cc);
  cloudAsr = new CloudAsr({ ...cc, contextText }, {
    onLog: (...args) => dlog('[asr:cloud]', ...args),
    onState: (st) => {
      if (st.state === 'local' || st.state === 'disabled') {
        if (cloudReady || cloudActive) dlog('[asr:cloud] fallback to local:', st.detail || st.state);
        flushPendingLocalFinal('cloud offline');
        cloudReady = false;
        cloudActive = false;
        cloudSuppressUntilSpeech = false;
        notifyEngine(cloudUsable ? ('本地兜底' + (st.detail ? ':' + st.detail : '')) : '本地');
      } else if (st.state === 'stopped') {
        clearPendingLocalFinal('stopped');
        cloudReady = false;
        cloudActive = false;
        cloudSuppressUntilSpeech = false;
        notifyEngine(cloudUsable ? '本地兜底' : '本地');
      } else if (st.state === 'connecting') {
        if (cloudActive) { cloudActive = false; cloudReady = false; notifyEngine('云端重连中'); }
      }
    },
    onReady: () => {
      cloudReady = true;
      lastCloudActivityAt = Date.now();
      dlog('[asr:cloud] ready; current local speech active=', localSpeechActive);
      maybeActivateCloud('ready');
      notifyEngine();
    },
    onPartial: (p) => {
      lastCloudActivityAt = Date.now();
      if (!cloudActive || cloudSuppressUntilSpeech) return;
      const cleaned = normalizeAsrText(p && p.text || '');
      if (cleaned) send('asr:partial', { text: cleaned });
    },
    onFinal: (p) => {
      lastCloudActivityAt = Date.now();
      if (!cloudActive) return;
      if (cloudSuppressUntilSpeech) {
        dlog('[asr:cloud] ignore suppressed final:', String((p && p.text) || '').slice(0, 40));
        return;
      }
      if (Date.now() < cloudIgnoreFinalUntil) {
        dlog('[asr:cloud] ignore late final (local fallback already emitted):', String((p && p.text) || '').slice(0, 40));
        return;
      }
      clearPendingLocalFinal('cloud final');
      const cooldown = Number(cfg.asr && cfg.asr.cloud && cfg.asr.cloud.localFinalCooldownMs);
      cloudLocalSuppressUntil = Date.now() + (cooldown > 0 ? cooldown : 1800);
      handleInterviewerFinal((p && p.text) || '', { source: 'cloud' });
    },
    onError: () => {},
  });
  if (cc.enabled && !cloudUsable) dlog('[asr:cloud] enabled=true but apiKey is empty; using local ASR');
  dlog('[asr:cloud] enabled=', !!cc.enabled, 'usable=', cloudUsable, 'model=', cc.model || '', 'contextChars=', contextText.length);
  if (cc.enabled && started && !paused) cloudAsr.start();
  notifyEngine(paused ? 'paused' : '');
}

function isRecentDup(text) {
  const norm = text.replace(/\s+/g, '');
  if (lastAuto.text === norm && Date.now() - lastAuto.at < 30000) return true;
  lastAuto = { text: norm, at: Date.now() };
  return false;
}

const MIN_FINAL_RMS = typeof cfg.asr?.minFinalRms === 'number' ? cfg.asr.minFinalRms : 0.0025;
function dropFinalReason(r, cleaned) {
  if (typeof r.uttRms === 'number' && r.uttRms < MIN_FINAL_RMS) return 'low-energy';
  const core = String(cleaned || '').replace(/[，。？！?!、,.：:；;\s]/g, '');
  if (!core) return 'empty-text';
  if (core.length === 1 && /^[我你他她它咱俺嗯啊哦呃额噢唉诶哈呀吧被了]$/.test(core)) return 'noise-text';
  return null;
}

function onMicAudio(f32) {
  if (!micAsr) return;
  try {
    const r = micAsr.feed(f32);
    if (r.final) {
      const cleaned = applyAsrFixes(dedupeAsrText(r.final));
      const rmsStr = typeof r.uttRms === 'number' ? (' rms=' + r.uttRms.toFixed(4)) : '';
      const drop = dropFinalReason(r, cleaned);
      if (drop) {
        dlog('[asr:mic] drop final(' + drop + '):', r.final, rmsStr);
        return;
      }
      if (!session) return;
      dlog('[asr:mic] final:', r.final, cleaned !== r.final ? ('=> ' + cleaned) : '', rmsStr);
      send('asr:final', { text: cleaned, speaker: null, role: 'candidate' });
      session.addUtterance(cleaned, null, 'candidate');
      qa.addTranscript(cleaned, 'candidate');
    }
  } catch (e) {
    if (!micErrLogged) {
      micErrLogged = true;
      dlog('[asr:mic] ERROR', e && e.stack || String(e));
    }
  }
}

function onAudio(f32, source) {
  if (!f32 || !f32.length) return;
  if (source === 'mic') { onMicAudio(f32); return; }
  try {
    const r = asr.feed(f32);
    if (cloudAsr) cloudAsr.push(f32);
    if (r.partial !== undefined) {
      const hasPartial = !!String(r.partial || '').trim();
      localSpeechActive = hasPartial;
      if (cloudActive && hasPartial && cloudSuppressUntilSpeech) {
        cloudSuppressUntilSpeech = false;
        dlog('[asr:cloud] next utterance started; enable cloud output');
      }
      if (!cloudActive && r.partial) send('asr:partial', { text: normalizeAsrText(r.partial) });
    }
    if (r.final) {
      const cleaned = normalizeAsrText(r.final);
      const rmsStr = typeof r.uttRms === 'number' ? (' rms=' + r.uttRms.toFixed(4)) : '';
      const drop = dropFinalReason(r, cleaned);
      let spk = null;
      let spkSim = null;
      const textCore = cleaned.replace(/[，。？！,.?!、\s]/g, '');
      if (r.uttSamples && speakerTracker && textCore.length >= 4) {
        const sres = speakerTracker.assign(r.uttSamples);
        if (sres) { spk = sres.label; spkSim = sres.sim; }
      }
      if (!drop && spk) lastLocalSpeaker = { label: spk, sim: spkSim, at: Date.now() };
      localSpeechActive = false;
      if (drop) {
        dlog('[asr] drop final(' + drop + ')[' + (r.finalSrc || 'stream') + ']:', r.final, rmsStr);
        if (!cloudActive) send('asr:no-question', { text: '', dropped: drop });
      } else if (cloudActive) {
        if (Date.now() < cloudLocalSuppressUntil) {
          dlog('[asr] ignore local final shortly after cloud final:', cleaned.slice(0, 80), rmsStr);
        } else {
          dlog('[asr] local final held (cloud active)[' + (r.finalSrc || 'stream') + ']:', cleaned.slice(0, 80), rmsStr);
          scheduleLocalFallback({
            rawFinal: r.final,
            cleaned,
            speaker: spk,
            spkSim,
            src: r.finalSrc,
            rmsStr,
          });
        }
      } else {
        dlog('[asr] final[' + (r.finalSrc || 'stream') + (r.offlineMs ? ' ' + r.offlineMs + 'ms' : '') + ']:', r.final, cleaned !== r.final ? ('=> ' + cleaned) : '', rmsStr, spk ? ('| 说话人' + spk + (spkSim != null ? ' sim=' + spkSim.toFixed(2) : '')) : '');
        if (r.finalSrc === 'sensevoice' && r.streamFinal && r.streamFinal !== r.final) dlog('[asr]   stream文本:', r.streamFinal);
        handleInterviewerFinal(r.final, { source: 'local', cleaned, speaker: spk, spkSim });
      }
    }
    if (r.endpoint) {
      localSpeechActive = false;
      if (cloudReady && !cloudActive) maybeActivateCloud('after-local-utterance', { suppress: true });
    }
  } catch (e) {
    if (!asrErrLogged) {
      asrErrLogged = true;
      dlog('[asr] ERROR', e && e.stack || String(e));
      console.error('[asr] error:', e && e.stack || e);
      send('asr:error', { message: String(e && e.message || e) });
    }
  }
}

function createWindow() {
  const area = screen.getPrimaryDisplay().workArea;
  const width = Math.min(540, area.width - 48);
  const height = Math.min(740, area.height - 48);
  win = new BrowserWindow({
    width,
    height,
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    minWidth: 360,
    minHeight: 320,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    hasShadow: false,
    title: '提词助手',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setContentProtection(true);
  win.loadFile(path.join(__dirname, '..', 'renderer', 'overlay.html'));
  win.on('closed', () => { win = null; });
}

function registerHotkeys() {
  const hk = cfg.hotkeys || {};
  const reg = (accel, fn) => {
    try {
      const ok = globalShortcut.register(accel, fn);
      if (!ok) console.error('[hotkey] register failed:', accel);
    } catch (e) { console.error('[hotkey] error', accel, e.message); }
  };
  reg(hk.toggle || 'Alt+Q', () => {
    if (!win) return;
    if (win.isVisible()) win.hide();
    else { win.show(); win.focus(); }
  });
  reg(hk.ask || 'Alt+H', () => {
    if (!started || !win) return;
    win.show(); win.focus();
    send('ui:focus-input');
  });
  reg(hk.pause || 'Alt+Z', () => {
    if (!started) return;
    setPaused(!paused);
  });
}

function discardPendingLocalFinal(reason) {
  if (!pendingLocalFinal) return;
  const p = pendingLocalFinal;
  pendingLocalFinal = null;
  if (p.timer) { clearTimeout(p.timer); p.timer = null; }
  if (!p.emitted) dlog('[asr:cloud] drop held local final (' + (reason || 'ended') + '):', p.cleaned.slice(0, 60));
}

function resetInterviewRuntime(tag) {
  discardPendingLocalFinal(tag || 'reset');
  try { if (asr) asr.reset(); } catch {}
  try { if (micAsr) micAsr.reset(); } catch {}
  try { if (speakerTracker) speakerTracker.reset(); } catch {}
  localSpeechActive = false;
  cloudSuppressUntilSpeech = false;
  cloudIgnoreFinalUntil = 0;
  cloudLocalSuppressUntil = 0;
  lastCloudActivityAt = 0;
  lastAuto = { text: '', at: 0 };
  lastFinalGuard = { norm: '', at: 0 };
  lastLocalSpeaker = { label: null, sim: null, at: 0 };
  asrErrLogged = false;
  micErrLogged = false;
}

function finishWarmup(t0) {
  warmReady = true;
  dlog('[asr] warmup done', (Date.now() - t0) + 'ms');
  send('app:warmup', { ready: true, warming: false, error: warmError, ms: Date.now() - t0 });
  if (DEV_FEED) startDevFeed();
}

function startWarmupOnce() {
  if (warmStarted) return;
  warmStarted = true;
  const t0 = Date.now();
  warmError = '';
  send('app:warmup', { ready: false, warming: true, phase: '正在加载离线识别模型…' });
  setTimeout(() => {
    try {
      const ok = asr.hasOffline();
      dlog('[asr] senseVoice=', ok, asr.offlineInitMs ? asr.offlineInitMs + 'ms' : '', asr.offlineErr || '');
      const micSv = micAsr.hasOffline();
      dlog('[asr] mic senseVoice=', micSv, '(shared)', micAsr.offlineErr || '');
    } catch (e) {
      warmError = String((e && e.message) || e);
      dlog('[asr] senseVoice init error', warmError);
    }
    send('app:warmup', { ready: false, warming: true, phase: '正在加载流式识别模型…' });
    setTimeout(() => {
      try { asr.init(); dlog('[asr] loopback engine ready', asr.initMs + 'ms'); } catch (e) { dlog('[asr] loopback engine error', String(e && e.message || e)); }
      try { micAsr.init(); dlog('[asr] mic engine ready', micAsr.initMs + 'ms'); } catch (e) { dlog('[asr] mic engine error', String(e && e.message || e)); }
      send('app:warmup', { ready: false, warming: true, phase: '正在加载声纹模型…' });
      setTimeout(() => {
        try {
          const spOk = speakerTracker.available();
          dlog('[speaker] model=', spOk, speakerTracker.initMs ? speakerTracker.initMs + 'ms' : '', speakerTracker.err || '');
        } catch (e) {
          dlog('[speaker] init error', String(e && e.message || e));
        }
        finishWarmup(t0);
      }, 20);
    }, 20);
  }, 20);
}

function startInterview(reason) {
  if (!warmReady) {
    startWarmupOnce();
    return { started, paused, warming: true };
  }
  if (started) {
    if (paused) setPaused(false);
    return { started, paused };
  }
  started = true;
  resetInterviewRuntime('start');
  const profile = activeSceneProfile();
  session = new Session(path.join(ROOT, cfg.paths.sessionsDir), { scene: snapshotScene(profile) });
  if (qa) qa.resetForSession(session, profile);
  paused = true;
  dlog('[interview] start session=', path.basename(session.dir), 'reason=', reason || 'button');
  setPaused(false);
  return { started, paused };
}

function endInterview() {
  if (!started) return { started, paused };
  dlog('[interview] end session=', session ? path.basename(session.dir) : '');
  started = false;
  paused = true;
  discardPendingLocalFinal('interview ended');
  if (cloudAsr) cloudAsr.stop();
  cloudReady = false;
  cloudActive = false;
  cloudSuppressUntilSpeech = false;
  localSpeechActive = false;
  if (qa) qa.endSession();
  if (session) {
    try { session.finish(); } catch (e) { dlog('[interview] finish session error:', String(e && e.message || e)); }
  }
  try { if (asr) asr.reset(); } catch {}
  try { if (micAsr) micAsr.reset(); } catch {}
  try { if (speakerTracker) speakerTracker.reset(); } catch {}
  lastAuto = { text: '', at: 0 };
  lastFinalGuard = { norm: '', at: 0 };
  lastLocalSpeaker = { label: null, sim: null, at: 0 };
  notifyEngine('paused');
  send('asr:state', { started, paused });
  send('history:changed', { reason: 'end' });
  return { started, paused };
}

function setPaused(next) {
  if (!started) return;
  paused = !!next;
  if (paused) {
    flushPendingLocalFinal('paused');
    if (cloudAsr) cloudAsr.stop();
    cloudReady = false;
    cloudActive = false;
    cloudSuppressUntilSpeech = false;
    localSpeechActive = false;
    notifyEngine('paused');
  } else {
    if (cloudUsable && cloudAsr) cloudAsr.start();
    notifyEngine(cloudUsable ? '本地兜底:连接中' : '本地');
  }
  send('asr:state', { started, paused });
}

// 仅用于联调：CP_FEED_WAV=path 时按实时节奏喂 wav，替代回环音频
function startDevFeed() {
  if (!DEV_FEED) return;
  try {
    const samples = asr.readWav16k(process.env.CP_FEED_WAV);
    const tail = new Float32Array(Math.round(2.0 * 16000));
    const all = new Float32Array(samples.length + tail.length);
    all.set(samples, 0);
    all.set(tail, samples.length);
    const chunk = 3200;
    let off = 0;
    dlog('[dev-feed] start', process.env.CP_FEED_WAV, 'dur(s)=', (samples.length / 16000).toFixed(1));
    const timer = setInterval(() => {
      if (off >= all.length) { clearInterval(timer); dlog('[dev-feed] done'); return; }
      const piece = all.subarray(off, Math.min(off + chunk, all.length));
      off += chunk;
      if (started && !paused) onAudio(new Float32Array(piece));
    }, 200);
  } catch (e) {
    dlog('[dev-feed] ERROR', e && e.stack || String(e));
  }
}

const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (!win.isVisible()) win.show(); win.focus(); }
  });

app.whenReady().then(() => {
  config.writeTemplateIfMissing();
  const sceneFileRel = (cfg.paths && cfg.paths.sceneProfilesFile) || 'data/scene-profiles.json';
  sceneStore = new SceneStore(path.isAbsolute(sceneFileRel) ? sceneFileRel : path.join(ROOT, sceneFileRel));
  const pinnedFileRel = (cfg.paths && cfg.paths.pinnedFile) || 'data/pinned.json';
  pinnedStore = new PinnedStore(path.isAbsolute(pinnedFileRel) ? pinnedFileRel : path.join(ROOT, pinnedFileRel));
  const bootScene = activeSceneProfile();
  kb = new KB(path.join(ROOT, cfg.paths.kbFile));
  session = started ? new Session(path.join(ROOT, cfg.paths.sessionsDir), { scene: snapshotScene(bootScene) }) : null;
  const svDir = path.join(ROOT, cfg.paths.senseVoiceDir || 'models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17');
  const asrShared = { online: null, offline: null, offlineTried: false };
  asr = new AsrEngine(cfg, path.join(ROOT, cfg.paths.modelDir), svDir, { shared: asrShared });
  micAsr = new AsrEngine(cfg, path.join(ROOT, cfg.paths.modelDir), svDir, { shared: asrShared });
  speakerTracker = new SpeakerTracker(cfg, path.join(ROOT, cfg.paths.speakerModel || 'models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx'));
  qa = new QA({ cfg, kb, session, factsPath: path.join(ROOT, cfg.paths.factsFile), sceneStore });
  if (started) qa.setScene(bootScene);
  qa.setEmitter((ch, payload) => {
    if (ch !== 'qa:llm-delta' && ch !== 'qa:fusion-delta') {
      const brief = { id: payload.id };
      if (payload.item) brief.item = payload.item.id;
      if (payload.kbId) brief.kbId = payload.kbId;
      if (payload.score !== undefined) brief.score = payload.score;
      if (payload.ms !== undefined) brief.ms = payload.ms;
      if (payload.reason) brief.reason = payload.reason;
      if (payload.error) brief.error = payload.error;
      if (payload.trigger) brief.trigger = payload.trigger;
      if (payload.via) brief.via = payload.via;
      if (payload.analysis) brief.conf = payload.analysis.confidence;
      if (payload.addedVariant !== undefined) brief.addedVariant = payload.addedVariant;
      if (payload.resolved) brief.resolved = String(payload.resolved).slice(0, 50);
      if (payload.anchor) brief.anchor = payload.anchor;
      if (payload.followup !== undefined) brief.followup = payload.followup;
      dlog('[emit]', ch, brief);
    }
    send(ch, payload);
  });

  setupCloudAsr();

  // 系统内录：getDisplayMedia → loopback 音频
  // 允许麦克风/回环/媒体权限（本机个人工具）
  const ALLOW_PERMS = new Set(['media', 'audioCapture', 'videoCapture', 'display-capture', 'displayCapture', 'speaker-selection']);
  electronSession.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
    callback(ALLOW_PERMS.has(permission));
  });
  electronSession.defaultSession.setPermissionCheckHandler((wc, permission) => ALLOW_PERMS.has(permission));
  electronSession.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      callback({ video: sources[0], audio: 'loopback' });
    } catch (e) {
      console.error('[capture] handler error', e.message);
      callback({});
    }
  });

  ipcMain.on('audio:chunk', (_e, f32, source) => { if (started && !paused) onAudio(f32, source || 'loop'); });
  ipcMain.on('ui:ready', () => startWarmupOnce());
  ipcMain.on('toggle-pause', () => { if (started) setPaused(!paused); });
  ipcMain.handle('interview:start', () => startInterview('button'));
  ipcMain.handle('interview:end', () => endInterview());
  ipcMain.on('window:hide', () => { if (win) win.hide(); });
  ipcMain.on('app:quit', () => app.quit());
  ipcMain.on('audio:status', (_e, s) => dlog('[capture]', s));
  ipcMain.on('qa:ask', (_e, { text, trigger }) => { if (started) qa.ask(text, trigger || 'manual'); });
  ipcMain.handle('kb:list', () => kb.list());
  ipcMain.handle('kb:save', (_e, item) => kb.upsert(item));
  ipcMain.handle('kb:delete', (_e, id) => { const ok = kb.remove(id); if (ok && pinnedStore) pinnedStore.remove(id); return ok; });
  ipcMain.handle('kb:reload', () => { kb.load(); return kb.items.length; });
  ipcMain.handle('pinned:list', () => {
    try { return pinnedPayload(); }
    catch (e) { return { ok: false, error: String(e && e.message || e), ids: [], items: [] }; }
  });
  ipcMain.handle('pinned:add', (_e, id) => {
    try {
      const sid = String(id || '').trim();
      const exists = !!kb.getById(sid) || (sceneStore ? sceneStore.list().some((p) => (p.extraItems || []).some((x) => x && x.id === sid)) : false);
      if (!exists) return { ok: false, error: '题目不存在' };
      pinnedStore.add(sid);
      dlog('[pinned] add', sid);
      return pinnedPayload();
    } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
  });
  ipcMain.handle('pinned:remove', (_e, id) => {
    try {
      const sid = String(id || '').trim();
      pinnedStore.remove(sid);
      dlog('[pinned] remove', sid);
      return pinnedPayload();
    } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
  });
  ipcMain.handle('scene:list', () => {
    try { return { ok: true, ...sceneStatePayload() }; }
    catch (e) { return { ok: false, error: String(e && e.message || e), profiles: [], activeProfileId: null, activeProfile: null, locked: started, counts: { available: 0, total: 0 }, stats: {} }; }
  });
  ipcMain.handle('scene:set-active', (_e, id) => {
    if (started) return { ok: false, error: '面试进行中，场景已锁定，结束后再切换' };
    try {
      sceneStore.setActive(id);
      dlog('[scene] active=', id || 'all');
      return { ok: true, ...sceneStatePayload() };
    } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
  });
  ipcMain.handle('scene:save', (_e, profile) => {
    if (started) return { ok: false, error: '面试进行中，场景已锁定，结束后再修改' };
    try {
      const saved = sceneStore.upsertProfile(profile);
      dlog('[scene] saved=', saved.id, 'name=', saved.name);
      return { ok: true, profile: saved, ...sceneStatePayload() };
    } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
  });
  ipcMain.handle('scene:delete', (_e, id) => {
    if (started) return { ok: false, error: '面试进行中，场景已锁定，结束后再修改' };
    try {
      const removed = sceneStore.deleteProfile(id);
      if (!removed) return { ok: false, error: '场景不存在' };
      dlog('[scene] deleted=', id);
      return { ok: true, ...sceneStatePayload() };
    } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
  });
  const sessionsRoot = () => path.join(ROOT, cfg.paths.sessionsDir);
  const activeSessionDir = () => (started && session ? session.dir : null);
  ipcMain.handle('history:list', () => {
    try {
      const items = listHistorySessions(sessionsRoot(), { activeDir: activeSessionDir() });
      return { ok: true, items };
    } catch (e) {
      return { ok: false, error: String(e && e.message || e), items: [] };
    }
  });
  ipcMain.handle('history:get', (_e, id) => {
    try {
      const r = readHistorySession(sessionsRoot(), id);
      const active = activeSessionDir();
      if (active && path.resolve(r.dir) === path.resolve(active)) return { ok: false, error: '当前面试进行中，结束后才能查看' };
      return { ok: true, id: r.id, data: r.data };
    } catch (e) {
      return { ok: false, error: String(e && e.message || e) };
    }
  });
  ipcMain.handle('history:delete', async (_e, id) => {
    try {
      const r = readHistorySession(sessionsRoot(), id);
      const active = activeSessionDir();
      if (active && path.resolve(r.dir) === path.resolve(active)) return { ok: false, error: '当前面试进行中，不能删除' };
      if (path.dirname(path.resolve(r.dir)) !== path.resolve(sessionsRoot())) return { ok: false, error: '非法记录路径' };
      await shell.trashItem(r.dir);
      dlog('[history] deleted (trash):', r.id);
      send('history:changed', { reason: 'delete' });
      return { ok: true, id: r.id };
    } catch (e) {
      return { ok: false, error: String(e && e.message || e) };
    }
  });
  ipcMain.handle('history:export', async (_e, { id, format }) => {
    try {
      const r = readHistorySession(sessionsRoot(), id);
      const active = activeSessionDir();
      if (active && path.resolve(r.dir) === path.resolve(active)) return { ok: false, error: '当前面试进行中，结束后才能导出' };
      const fmt = format === 'json' ? 'json' : 'md';
      const namePart = String(r.id || 'session').replace(/[\\/:*?"<>|]/g, '_');
      const baseName = `面试记录_${namePart}`;
      const defaultPath = path.join(app.getPath('documents'), baseName + (fmt === 'json' ? '.json' : '.md'));
      const content = fmt === 'json' ? JSON.stringify(r.data, null, 2) : sessionToMarkdown(r.id, r.data);
      const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title: fmt === 'json' ? '导出面试记录 JSON' : '导出面试记录 Markdown',
        defaultPath,
        filters: fmt === 'json'
          ? [{ name: 'JSON', extensions: ['json'] }]
          : [{ name: 'Markdown', extensions: ['md'] }],
      });
      if (canceled || !filePath) return { ok: true, canceled: true };
      await fs.promises.writeFile(filePath, content, 'utf8');
      dlog('[history] exported', fmt, r.id, '->', path.basename(filePath));
      return { ok: true, canceled: false, path: filePath };
    } catch (e) {
      return { ok: false, error: String(e && e.message || e) };
    }
  });
  ipcMain.handle('app:get-state', () => {
    const sceneActive = activeSceneProfile();
    const sceneCnt = sceneCounts(kb.items, sceneActive);
    return {
    kbTotal: kb.items.length,
    kbEnabled: kb.items.filter((i) => i.enabled !== false).length,
    llmConfigured: !!(cfg.llm && cfg.llm.apiKey),
    llmModel: cfg.llm && cfg.llm.model,
    llmBaseUrl: cfg.llm && cfg.llm.baseUrl,
    hotkeys: cfg.hotkeys,
    sessionDir: session ? path.relative(ROOT, session.dir) : '',
    factsLen: (() => { try { return fs.readFileSync(path.join(ROOT, cfg.paths.factsFile), 'utf8').length; } catch { return 0; } })(),
    asrModel: path.basename(cfg.paths.modelDir),
    asrSecondPass: !!asr.offline,
    asrEngine: { mode: cloudActive ? 'cloud' : 'local', cloudEnabled: cloudUsable, detail: cloudDetail },
    speakerEnabled: !!(speakerTracker && speakerTracker.extractor),
    micEnabled: cfg.capture ? cfg.capture.mic !== false : true,
    started,
    paused,
    modelsReady: warmReady,
    modelsWarming: warmStarted && !warmReady,
    modelsError: warmError,
    devFeed: DEV_FEED,
    scene: {
      activeProfileId: sceneActive ? sceneActive.id : null,
      name: sceneActive ? sceneActive.name : '',
      company: sceneActive ? sceneActive.company : '',
      round: sceneActive ? sceneActive.round : '',
      direction: sceneActive ? sceneActive.direction : '',
      available: sceneCnt.available,
      total: sceneCnt.total,
    },
    };
  });

  Menu.setApplicationMenu(null);
  createWindow();
  dlog('[app] window created, llmConfigured=', !!cfg.llm.apiKey, 'kb=', kb.items.length, 'started=', started, 'paused=', paused, 'feed=', process.env.CP_FEED_WAV || '');
  registerHotkeys();
  if (process.env.CP_AUTO_QUIT_MS) setTimeout(() => app.quit(), Number(process.env.CP_AUTO_QUIT_MS));
  win.webContents.once('did-finish-load', () => {
    dlog('[app] renderer loaded');
    send('asr:state', { started, paused });
    send('asr:engine', { mode: cloudActive ? 'cloud' : 'local', cloudEnabled: cloudUsable, detail: cloudDetail });
    send('app:warmup', { ready: warmReady, warming: warmStarted && !warmReady, error: warmError });
    setTimeout(() => { startWarmupOnce(); }, 1500);
  });

  app.on('window-all-closed', () => { app.quit(); });
});
}

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  try { if (cloudAsr) cloudAsr.stop(); } catch {}
});
