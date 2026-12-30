const $ = (id) => document.getElementById(id);
const els = {
  dot: $('dot'), tabAsk: $('tab-ask'), tabKb: $('tab-kb'), tabScene: $('tab-scene'), tabHistory: $('tab-history'),
  viewStart: $('view-start'), viewAsk: $('view-ask'), viewKb: $('view-kb'), viewScene: $('view-scene'), viewHistory: $('view-history'),
  inputbar: $('inputbar'),
  btnStart: $('btn-start'), btnEnd: $('btn-end'),
  btnPause: $('btn-pause'), btnHide: $('btn-hide'), btnQuit: $('btn-quit'), btnOpacity: $('btn-opacity'),
  startStatus: $('start-status'), startCloudTip: $('start-cloud-tip'), startWarmup: $('start-warmup'),
  startScene: $('start-scene'), startSceneInfo: $('start-scene-info'), startSceneManage: $('start-scene-manage'),
  sceneNew: $('scene-new'), sceneReload: $('scene-reload'), sceneLockHint: $('scene-lock-hint'),
  sceneNotice: $('scene-notice'), sceneList: $('scene-list'),
  transcript: $('transcript'), hist: $('hist'), liveText: $('live-text'), pinnedBar: $('pinned-bar'),
  qaEmpty: $('qa-empty'), qaBody: $('qa-body'), badge: $('badge'), qtime: $('qtime'),
  question: $('question'), resolvedLine: $('resolved-line'), answer: $('answer'), cands: $('cands'),
  fusionWrap: $('fusion-wrap'), fusionBadge: $('fusion-badge'), fusionTime: $('fusion-time'), fusionAnswer: $('fusion-answer'),
  kbSearch: $('kb-search'), kbNew: $('kb-new'), kbReload: $('kb-reload'), kbList: $('kb-list'), kbPinnedCount: $('pinned-count'), kbOnlyPinned: $('kb-only-pinned'),
  historyListView: $('history-list-view'), historyDetailView: $('history-detail-view'),
  historyCount: $('history-count'), historyRefresh: $('history-refresh'), historyList: $('history-list'),
  historyBack: $('history-back'), historyDetailTitle: $('history-detail-title'),
  historyExportMd: $('history-export-md'), historyExportJson: $('history-export-json'), historyDelete: $('history-delete'),
  historyDetailMeta: $('history-detail-meta'), historyNotice: $('history-notice'), historyDetailBody: $('history-detail-body'),
  input: $('ask-input'), askBtn: $('ask-btn'),
  statLeft: $('stat-left'), statRight: $('stat-right'),
};

const state = {
  hist: [],
  captureState: 'ready',
  captureText: '待开始',
  kbItems: [],
  kbFilter: '',
  kbEditing: null,
  newDraft: null,
  appState: null,
  asrEngine: { mode: 'local', cloudEnabled: false, detail: '' },
  started: false,
  paused: false,
  activeTab: 'ask',
  stateApplied: false,
  historyItems: [],
  historyDetailId: null,
  historyDetail: null,
  historyNoticeTimer: null,
  historyDeleting: false,
  warmup: { ready: false, warming: false, error: '' },
  starting: false,
  sceneProfiles: [],
  sceneStats: {},
  sceneActiveId: null,
  sceneCounts: { available: 0, total: 0 },
  sceneLocked: false,
  sceneLoaded: false,
  sceneEditing: null,
  sceneNewDraft: null,
  sceneKbItems: [],
  sceneKbLoaded: false,
  sceneNoticeTimer: null,
  pinnedIds: [],
  pinnedItems: [],
  pinnedLoaded: false,
  pinnedMoreOpen: false,
  kbOnlyPinned: false,
};

function renderViews() {
  const tab = state.activeTab;
  els.tabAsk.classList.toggle('active', tab === 'ask');
  els.tabKb.classList.toggle('active', tab === 'kb');
  els.tabScene.classList.toggle('active', tab === 'scene');
  els.tabHistory.classList.toggle('active', tab === 'history');
  els.viewKb.classList.toggle('hidden', tab !== 'kb');
  els.viewScene.classList.toggle('hidden', tab !== 'scene');
  els.viewHistory.classList.toggle('hidden', tab !== 'history');
  els.viewStart.classList.toggle('hidden', !(tab === 'ask' && !state.started));
  els.viewAsk.classList.toggle('hidden', !(tab === 'ask' && state.started));
  els.inputbar.classList.toggle('hidden', !(tab === 'ask' && state.started));
  els.btnPause.classList.toggle('hidden', !state.started);
  els.btnEnd.classList.toggle('hidden', !state.started);
}

function showTab(t) {
  const prevTab = state.activeTab;
  state.activeTab = t === 'kb' ? 'kb' : (t === 'scene' ? 'scene' : (t === 'history' ? 'history' : 'ask'));
  if (prevTab === 'ask' && state.activeTab !== 'ask' && state.pinnedMoreOpen) {
    state.pinnedMoreOpen = false;
    renderPinnedBar();
  }
  renderViews();
  if (state.activeTab === 'kb') loadKb();
  else if (state.activeTab === 'scene') loadSceneTab();
  else if (state.activeTab === 'history') loadHistoryList();
}

function setDot(kind) {
  els.dot.className = 'dot' + (kind ? ' ' + kind : '');
}

function renderStatus() {
  const st = state.appState || {};
  const cap = !state.started ? '待开始'
    : (state.paused ? '已暂停'
      : (state.captureState === 'live' ? '收音中' : state.captureText));
  const eng = state.asrEngine || {};
  const engLabel = eng.mode === 'cloud' ? '云端' : (eng.cloudEnabled ? '本地兜底' : '本地');
  const activeScene = state.sceneProfiles.find((p) => p.id === state.sceneActiveId);
  const scenePart = activeScene ? ` · 场景 ${activeScene.name}` : '';
  const counts = sceneDisplayCounts();
  els.statLeft.textContent = `${cap}${scenePart} · 题库 ${counts.available}/${counts.total} · LLM ${st.llmConfigured ? st.llmModel : '未配Key'} · ASR ${engLabel}`;
  const hk = st.hotkeys || {};
  els.statRight.textContent = `${hk.toggle || 'Alt+Q'} 显隐 · ${hk.ask || 'Alt+H'} 提问 · ${hk.pause || 'Alt+Z'} 暂停`;
}

function sceneDisplayCounts() {
  const st = state.appState || {};
  if (!state.sceneLoaded) {
    const total = Number(st.kbEnabled ?? st.kbTotal ?? 0);
    return { available: Number.isFinite(total) ? total : 0, total: Number.isFinite(total) ? total : 0 };
  }
  const active = state.sceneProfiles.find((p) => p.id === state.sceneActiveId);
  if (active) {
    const stat = state.sceneStats[active.id];
    if (stat) return stat;
  }
  const c = state.sceneCounts || {};
  return { available: Number(c.available) || 0, total: Number(c.total) || 0 };
}

function renderStartInfo() {
  if (!els.startStatus) return;
  const st = state.appState || {};
  const eng = state.asrEngine || {};
  const activeScene = state.sceneProfiles.find((p) => p.id === state.sceneActiveId);
  const counts = sceneDisplayCounts();
  const kbText = activeScene
    ? `场景 ${activeScene.name} · 题库 ${counts.available}/${counts.total}`
    : `题库 ${counts.available}/${counts.total}`;
  const llmText = st.llmConfigured ? `LLM ${st.llmModel || '已配置'}` : 'LLM 未配置 Key（仅题库直中可用）';
  const asrText = `ASR ${eng.mode === 'cloud' ? '云端' : (eng.cloudEnabled ? '云端优先（本地兜底）' : '本地')}`;
  els.startStatus.textContent = `${kbText} · ${llmText} · ${asrText}`;
  els.startCloudTip.classList.toggle('hidden', !eng.cloudEnabled);
  renderStartSceneInfo();
  renderStartButton();
}

function renderStartScene() {
  if (!els.startScene) return;
  const sel = els.startScene;
  sel.innerHTML = '';
  const allOpt = document.createElement('option');
  allOpt.value = '__all__';
  allOpt.textContent = '全部题库（不按场景过滤）';
  sel.appendChild(allOpt);
  for (const p of state.sceneProfiles) {
    const opt = document.createElement('option');
    opt.value = p.id;
    const dims = [p.company, p.round, p.direction].filter(Boolean).join(' / ');
    opt.textContent = dims ? `${p.name}（${dims}）` : p.name;
    sel.appendChild(opt);
  }
  const hasActive = state.sceneActiveId && state.sceneProfiles.some((p) => p.id === state.sceneActiveId);
  sel.value = hasActive ? state.sceneActiveId : '__all__';
  sel.disabled = !state.sceneLoaded || state.started || state.starting;
  if (els.startSceneManage) els.startSceneManage.disabled = state.starting;
  renderStartSceneInfo();
}

function renderStartSceneInfo() {
  if (!els.startSceneInfo) return;
  if (!state.sceneLoaded) { els.startSceneInfo.textContent = '正在加载场景…'; return; }
  const active = state.sceneProfiles.find((p) => p.id === state.sceneActiveId);
  const counts = sceneDisplayCounts();
  if (active) {
    els.startSceneInfo.textContent = `可用题 ${counts.available} / 全库启用 ${counts.total} 题 · 仅使用匹配该场景的题目`;
  } else if (!state.sceneProfiles.length) {
    els.startSceneInfo.textContent = `可用题 ${counts.total} / 全库启用 ${counts.total} 题（尚未配置场景预设）`;
  } else {
    els.startSceneInfo.textContent = `可用题 ${counts.total} / 全库启用 ${counts.total} 题 · 当前未按场景过滤`;
  }
}

function applyScenePayload(res) {
  if (!res || !res.ok) return false;
  state.sceneProfiles = Array.isArray(res.profiles) ? res.profiles : [];
  state.sceneStats = res.stats && typeof res.stats === 'object' ? res.stats : {};
  state.sceneActiveId = res.activeProfileId || null;
  state.sceneCounts = res.counts && typeof res.counts === 'object'
    ? { available: Number(res.counts.available) || 0, total: Number(res.counts.total) || 0 }
    : { available: 0, total: 0 };
  state.sceneLocked = !!res.locked || state.started;
  state.sceneLoaded = true;
  if (state.sceneLocked) state.sceneEditing = null;
  renderStartScene();
  renderStartInfo();
  renderStatus();
  if (state.activeTab === 'scene') renderScenes();
  loadPinned();
  return true;
}

async function loadScenes() {
  try {
    if (!window.cp.sceneList) return false;
    const res = await window.cp.sceneList();
    return applyScenePayload(res);
  } catch { return false; }
}

function renderStartButton() {
  if (!els.btnStart) return;
  if (state.starting) {
    els.btnStart.disabled = true;
    els.btnStart.textContent = '正在开始…';
  } else if (!state.warmup.ready) {
    els.btnStart.disabled = true;
    els.btnStart.textContent = state.warmup.warming ? '正在准备本地模型…' : '正在启动…';
  } else {
    els.btnStart.disabled = false;
    els.btnStart.textContent = '开始面试';
  }
  if (els.startWarmup) {
    const show = !state.warmup.ready;
    els.startWarmup.classList.toggle('hidden', !show);
    els.startWarmup.textContent = state.warmup.error
      ? ('本地模型预热失败：' + state.warmup.error)
      : (state.warmup.phase || '正在加载本地识别模型…');
  }
}

async function refreshState() {
  try {
    const [st, sc, pn] = await Promise.all([
      window.cp.getState().catch(() => null),
      window.cp.sceneList ? window.cp.sceneList().catch(() => null) : Promise.resolve(null),
      window.cp.pinnedList ? window.cp.pinnedList().catch(() => null) : Promise.resolve(null),
    ]);
    if (st) {
      state.appState = st;
      if (st.asrEngine) state.asrEngine = st.asrEngine;
      state.warmup = {
        ready: !!st.modelsReady,
        warming: !!st.modelsWarming,
        error: st.modelsError || '',
        phase: '',
      };
    }
    if (sc) applyScenePayload(sc);
    if (pn) applyPinnedPayload(pn);
    if (!state.stateApplied && state.appState) {
      applyInterviewState({ started: !!state.appState.started, paused: !!state.appState.paused });
    }
  } catch {}
  renderStatus();
  renderStartInfo();
}

window.cp.on('app:warmup', (d) => {
  if (!d) return;
  state.warmup = { ready: !!d.ready, warming: !!d.warming, error: d.error || '', phase: d.phase || '' };
  renderStartInfo();
  renderStartButton();
});

window.cp.on('asr:engine', (d) => {
  if (!d) return;
  state.asrEngine = d;
  renderStatus();
  renderStartInfo();
});

window.updateCaptureStatus = (st, detail) => {
  if ((!state.started || state.paused) && st === 'live') { renderStatus(); return; }
  const prev = state.captureState;
  state.captureState = st;
  if (st === 'live') {
    state.captureText = '收音中';
    setDot('live');
    if (prev === 'error' || prev === 'init' || els.liveText.textContent === '等待收音…' || els.liveText.textContent.startsWith('抓音失败')) {
      els.liveText.textContent = '…';
    }
  }
  else if (st === 'paused') { state.captureText = '已暂停'; setDot('paused'); }
  else if (st === 'ready') { state.captureText = '待开始'; setDot(''); }
  else if (st === 'error') { state.captureText = '抓音失败'; setDot('error'); els.liveText.textContent = '抓音失败：' + (detail || '') + '（可手动输入提问）'; }
  renderStatus();
};

// ---------- transcript ----------
function pushFinal(text, speaker, role) {
  state.hist.push({ text, speaker: speaker || null, role: role || 'interviewer' });
  if (state.hist.length > 40) state.hist.shift();
  const shown = state.hist.slice(-8);
  els.hist.innerHTML = '';
  for (const line of shown) {
    const d = document.createElement('div');
    if (line.role === 'candidate') {
      d.className = 'me';
      d.textContent = '我：' + line.text;
    } else {
      d.textContent = (line.speaker ? ('说话人' + line.speaker) : '面试官') + '：' + line.text;
    }
    els.hist.appendChild(d);
  }
  els.transcript.scrollTop = els.transcript.scrollHeight;
}

function setLive(text, interim) {
  els.liveText.textContent = text || '…';
  els.liveText.classList.toggle('interim', !!interim);
}

// ---------- QA ----------
let cur = { id: 0 };

function resetPromptView() {
  state.hist = [];
  els.hist.innerHTML = '';
  setLive('等待收音…', false);
  cur = { id: 0 };
  els.qaEmpty.classList.remove('hidden');
  els.qaBody.classList.add('hidden');
  resetFusion();
  els.resolvedLine.classList.add('hidden');
  els.resolvedLine.textContent = '';
  els.question.textContent = '—';
  els.answer.textContent = '';
  els.cands.innerHTML = '';
  els.badge.textContent = '—';
  els.badge.className = 'badge';
  els.qtime.textContent = '';
  els.input.value = '';
}

function applyInterviewState(d) {
  if (!d) return;
  const wasStarted = state.started;
  const startedChanged = wasStarted !== !!d.started;
  state.started = !!d.started;
  state.paused = !!d.paused;
  if (state.started && !wasStarted) setAlpha(0); // 开始面试：切换为标准透明度
  if (!state.started && wasStarted) setAlpha(1); // 结束面试回到准备页：不透明
  if (!state.started) {
    if (wasStarted) resetPromptView();
    state.captureState = 'ready';
    state.captureText = '待开始';
    setDot('');
  } else if (state.paused) {
    window.updateCaptureStatus('paused');
    els.btnPause.textContent = '▶';
  } else {
    window.updateCaptureStatus('live');
    els.btnPause.textContent = '⏸';
  }
  state.stateApplied = true;
  if (!state.started && state.pinnedMoreOpen) {
    state.pinnedMoreOpen = false;
    renderPinnedBar();
  }
  state.sceneLocked = state.started;
  if (startedChanged) {
    if (state.sceneLocked) state.sceneEditing = null;
    renderStartScene();
    if (state.activeTab === 'scene') renderScenes();
    loadScenes();
  }
  renderViews();
  renderStatus();
  renderStartInfo();
}

function renderCands(cands, excludeId) {
  els.cands.innerHTML = '';
  (cands || []).filter((c) => c.id !== excludeId).slice(0, 3).forEach((c) => {
    const b = document.createElement('span');
    b.className = 'cand';
    b.textContent = `相关：${c.question}（${c.score}）`;
    b.title = '点击直接提问';
    b.onclick = () => { window.cp.ask(c.question, 'manual'); };
    els.cands.appendChild(b);
  });
}

function setBadge(text, cls) {
  els.badge.className = 'badge' + (cls ? ' ' + cls : '');
  els.badge.textContent = text;
}

// 题库答案渲染：普通文本分段 + 「追问」逐条渲染为可折叠 <details>
function renderAnswer(el, text) {
  el.innerHTML = '';
  const lines = String(text || '').split('\n');
  let buf = [];
  let inFuSection = false;
  const flushBuf = () => {
    if (!buf.length) return;
    const seg = document.createElement('div');
    seg.className = 'seg';
    seg.textContent = buf.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
    if (seg.textContent.trim()) el.appendChild(seg);
    buf = [];
  };
  const addFu = (tag, q, a) => {
    flushBuf();
    const det = document.createElement('details');
    det.className = 'fu';
    const sum = document.createElement('summary');
    const t = document.createElement('span');
    t.className = 'fu-tag';
    t.textContent = tag;
    const qs = document.createElement('span');
    qs.className = 'fu-q';
    qs.textContent = q;
    sum.append(t, qs);
    const body = document.createElement('div');
    body.className = 'fu-body';
    body.textContent = a || '（无）';
    det.append(sum, body);
    el.appendChild(det);
  };
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^常见追问\s*$/.test(trimmed)) { inFuSection = true; buf.push(line); continue; }
    if (/^追问\s*[×xX\d]*\s*\+?\s*一句话加答\s*$/.test(trimmed)) continue;
    const m = line.match(/^\s*-\s*(追问\s*\d*[^：:]*)[：:]\s*(.+)$/);
    if (m) {
      const rest = m[2];
      const k = rest.indexOf('→');
      const q = (k >= 0 ? rest.slice(0, k) : rest).trim();
      const a = k >= 0 ? rest.slice(k + 1).trim().replace(/^加答[：:]\s*/, '') : '';
      addFu(m[1].replace(/\s+/g, ' ').trim(), q, a);
      continue;
    }
    if (inFuSection) {
      const m2 = line.match(/^\s*-\s*(.+?)\s*(?:→|->)\s*(.+)$/);
      if (m2) { addFu('追问', m2[1].trim(), m2[2].trim()); continue; }
      if (!trimmed) { inFuSection = false; buf.push(line); continue; }
    }
    buf.push(line);
  }
  flushBuf();
}

function resetFusion() {
  els.qaBody.classList.remove('split');
  els.fusionWrap.classList.add('hidden');
  els.fusionAnswer.textContent = '';
  els.fusionTime.textContent = '';
}

function qaStart(d) {
  if (!state.started) return;
  cur = { id: d.id, question: d.question, ans: '' };
  els.qaEmpty.classList.add('hidden');
  els.qaBody.classList.remove('hidden');
  resetFusion();
  els.resolvedLine.classList.add('hidden');
  els.resolvedLine.textContent = '';
  setBadge('检索题库…', '');
  els.qtime.textContent = d.trigger === 'auto' ? '自动识别的问题' : '';
  els.question.textContent = d.question;
  els.answer.textContent = '';
  els.cands.innerHTML = '';
}

window.cp.on('qa:resolved', (d) => {
  if (d.id !== cur.id) return;
  const changed = d.resolved && d.resolved !== cur.question;
  if (!changed && !d.anchorTitle) return;
  let t = '';
  if (changed) t += `理解为：${d.resolved}`;
  if (d.anchorTitle) t += (t ? ' · ' : '') + `话题：${d.anchorTitle}`;
  els.resolvedLine.textContent = t;
  els.resolvedLine.classList.remove('hidden');
});

window.cp.on('qa:analyze', (d) => {
  if (d.id !== cur.id) return;
  setBadge('AI 预分析中…', '');
  els.qtime.textContent = d.bm25Hit ? 'BM25 弱命中，大模型复核是否题库变体…' : '题库未直中，大模型预分析是否题库变体…';
  els.answer.textContent = '';
  renderCands(d.candidates, null);
});

window.cp.on('qa:kb-ai', (d) => {
  if (d.id !== cur.id) return;
  setBadge(`题库命中·AI预分析 · ${d.item.source || '题库'}`, 'kb');
  const conf = d.analysis && d.analysis.confidence ? d.analysis.confidence : '-';
  els.qtime.textContent = `置信 ${conf}${d.corrected ? ' · 已纠正 BM25 候选' : ''}${d.addedVariant ? ' · 已记为新变体' : ''} · ${d.ms}ms`;
  els.question.textContent = d.question;
  renderAnswer(els.answer, d.item.answer || '（空）');
  els.answer.scrollTop = 0;
  renderCands(d.candidates, d.item.id);
});

window.cp.on('qa:kb-knowledge', (d) => {
  if (d.id !== cur.id) return;
  const tag = (d.item.tags || []).filter((t) => t !== '八股').slice(0, 2).join('·');
  setBadge(`知识题${tag ? ' · ' + tag : ''} · 生成中…`, 'llm');
  const parts = [];
  if (d.analysis && d.analysis.confidence) parts.push(`置信 ${d.analysis.confidence}`);
  if (d.addedVariant) parts.push('已记为新变体');
  if (d.ms) parts.push(`${d.ms}ms`);
  els.qtime.textContent = parts.join(' · ');
  els.answer.textContent = '';
  renderCands(d.candidates || [], d.item.id);
});

window.cp.on('qa:fusion-start', (d) => {
  if (d.id !== cur.id) return;
  els.fusionWrap.classList.remove('hidden');
  els.qaBody.classList.add('split');
  els.fusionBadge.className = 'badge llm';
  els.fusionBadge.textContent = `AI 融合版 · 依据 ${d.kbId}`;
  els.fusionTime.textContent = '生成中…';
  els.fusionAnswer.textContent = '';
});

window.cp.on('qa:fusion-delta', (d) => {
  if (d.id !== cur.id) return;
  els.fusionAnswer.textContent += d.delta;
  els.fusionAnswer.scrollTop = els.fusionAnswer.scrollHeight;
});

window.cp.on('qa:fusion-done', (d) => {
  if (d.id !== cur.id) return;
  if (d.answer) els.fusionAnswer.textContent = d.answer;
  if (d.error) {
    els.fusionBadge.className = 'badge err';
    els.fusionBadge.textContent = 'AI 融合版 · 失败';
    els.fusionTime.textContent = d.error;
    if (!d.answer) els.fusionAnswer.textContent = '融合生成失败：' + d.error;
  } else {
    els.fusionTime.textContent = `${d.ms}ms`;
  }
});

window.cp.on('kb:changed', () => {
  if (state.kbEditing == null && !els.viewKb.classList.contains('hidden')) loadKb();
  if (state.sceneLoaded) loadScenes();
  if (state.activeTab === 'scene' && state.sceneKbLoaded) loadSceneKb().then(() => { if (state.activeTab === 'scene') renderScenes(); });
});

window.cp.on('qa:kb', (d) => {
  if (d.id !== cur.id) return;
  setBadge(`题库命中 · ${d.item.source || '题库'}`, 'kb');
  els.qtime.textContent = `score ${d.score} · ${d.ms}ms`;
  els.question.textContent = d.question;
  renderAnswer(els.answer, d.item.answer || '（空）');
  els.answer.scrollTop = 0;
  renderCands(d.candidates, d.item.id);
});

window.cp.on('qa:miss', (d) => {
  if (d.id !== cur.id) return;
  setBadge('题库未命中', 'miss');
  els.qtime.textContent = `${d.ms}ms`;
  els.answer.textContent = d.reason === 'no_llm'
    ? '未配置 LLM Key（config/local.json 的 llm.apiKey），且题库未命中。\n可手动输入或补充题库。'
    : '未命中，且无可用答案。';
  renderCands(d.candidates, null);
});

window.cp.on('qa:llm-start', (d) => {
  if (d.id !== cur.id) return;
  setBadge('AI 生成中…', 'llm');
  els.qtime.textContent = '';
  els.answer.textContent = '';
  renderCands(d.candidates, null);
});

window.cp.on('qa:llm-delta', (d) => {
  if (d.id !== cur.id) return;
  els.answer.textContent += d.delta;
  els.answer.scrollTop = els.answer.scrollHeight;
});

window.cp.on('qa:llm-done', (d) => {
  if (d.id !== cur.id) return;
  const isK = d.mode === 'knowledge';
  if (d.answer) els.answer.textContent = d.answer;
  if (d.error) {
    setBadge(isK ? '知识题生成失败' : 'AI 生成失败', 'err');
    els.qtime.textContent = `${d.ms}ms · ${d.error}`;
    if (!d.answer) els.answer.textContent = '生成失败：' + d.error;
  } else {
    setBadge(isK ? `知识题 · AI 生成 · ${d.ms}ms` : `AI 生成 · ${d.ms}ms`, 'llm');
    els.qtime.textContent = '';
  }
});

window.cp.on('qa:start', qaStart);

// ---------- asr events ----------
window.cp.on('asr:partial', (d) => {
  if (!state.started) return;
  if (d.text) setLive(d.text, true);
});
window.cp.on('asr:final', (d) => {
  if (!state.started) return;
  pushFinal(d.text, d.speaker, d.role);
  setLive('…', false);
});
window.cp.on('asr:no-question', () => {});
window.cp.on('asr:error', (d) => { state.captureState = 'error'; state.captureText = 'ASR 错误'; setDot('error'); renderStatus(); });
window.cp.on('asr:state', (d) => {
  applyInterviewState(d);
});
window.cp.on('ui:focus-input', () => {
  if (!state.started) return;
  showTab('ask');
  els.input.focus();
  els.input.select();
});

// ---------- history ----------
function fmtDT(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function fmtClock(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function fmtDuration(startIso, endIso) {
  const s = Date.parse(startIso);
  const e = Date.parse(endIso);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return '';
  const sec = Math.round((e - s) / 1000);
  if (sec < 60) return `${sec}秒`;
  const m = Math.floor(sec / 60);
  const r = sec % 60;
  if (m < 60) return r ? `${m}分${r}秒` : `${m}分钟`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm ? `${h}小时${rm}分` : `${h}小时`;
}
function historySourceText(qa) {
  const ms = typeof qa.ms === 'number' ? `${qa.ms}ms` : '';
  const score = typeof qa.score === 'number' ? `，score=${qa.score.toFixed(2)}` : '';
  if (qa.source === 'kb') {
    return `题库命中（${qa.kbId || '-'}${qa.via === 'ai-analyze' ? '，AI预分析' : ''}${score}${ms ? '，' + ms : ''}）`;
  }
  if (qa.source === 'fusion') return `AI 融合版·依据题库（${qa.kbId || '-'}${ms ? '，' + ms : ''}）`;
  if (qa.source === 'knowledge') return `知识题·AI 生成（依据 ${qa.kbId || '-'}${ms ? '，' + ms : ''}）`;
  if (qa.source === 'llm') return `AI 生成${ms ? `（${ms}）` : ''}`;
  return '未命中 / 无答案';
}
function showHistoryNotice(msg, isErr) {
  if (state.historyNoticeTimer) { clearTimeout(state.historyNoticeTimer); state.historyNoticeTimer = null; }
  els.historyNotice.textContent = msg;
  els.historyNotice.classList.toggle('error', !!isErr);
  els.historyNotice.classList.remove('hidden');
  state.historyNoticeTimer = setTimeout(() => {
    state.historyNoticeTimer = null;
    els.historyNotice.classList.add('hidden');
  }, 5000);
}
function hideHistoryNotice() {
  if (state.historyNoticeTimer) { clearTimeout(state.historyNoticeTimer); state.historyNoticeTimer = null; }
  els.historyNotice.classList.add('hidden');
  els.historyNotice.textContent = '';
}
function showHistoryListPane() {
  els.historyDetailView.classList.add('hidden');
  els.historyListView.classList.remove('hidden');
}
function showHistoryDetailPane() {
  els.historyListView.classList.add('hidden');
  els.historyDetailView.classList.remove('hidden');
}
function renderHistoryList() {
  els.historyList.innerHTML = '';
  els.historyCount.textContent = state.historyItems.length ? `${state.historyItems.length} 场` : '';
  if (!state.historyItems.length) {
    const e = document.createElement('div');
    e.className = 'history-empty';
    e.textContent = '暂无已结束的面试记录。点击「提词」页的「开始面试」并结束后，本场记录会出现在这里。';
    els.historyList.appendChild(e);
    return;
  }
  for (const item of state.historyItems) {
    const card = document.createElement('div');
    card.className = 'history-card';
    const main = document.createElement('div');
    main.className = 'history-card-main';
    const top = document.createElement('div');
    top.className = 'history-card-top';
    const time = document.createElement('span');
    time.className = 'history-card-time';
    time.textContent = fmtDT(item.startedAt);
    const meta = document.createElement('span');
    meta.className = 'history-card-meta';
    const dur = fmtDuration(item.startedAt, item.endedAt);
    const scenePart = item.scene && item.scene.name ? `场景 ${item.scene.name} · ` : '';
    meta.textContent = `${scenePart}转写 ${item.transcriptCount} 条 · 问答 ${item.qaCount} 条${dur ? ` · 时长 ${dur}` : ''}`;
    top.append(time, meta);
    const prev = document.createElement('div');
    prev.className = 'history-card-preview';
    prev.textContent = item.preview || (item.qaCount ? '（无预览）' : '（无问答，仅转写）');
    main.append(top, prev);
    const del = document.createElement('button');
    del.className = 'history-card-del';
    del.textContent = '删除';
    del.title = '移入回收站';
    del.onclick = async (ev) => {
      ev.stopPropagation();
      const ok = await deleteHistoryItem(item.id);
      if (ok) await loadHistoryList();
    };
    card.append(main, del);
    card.onclick = () => openHistoryDetail(item.id);
    els.historyList.appendChild(card);
  }
}
async function loadHistoryList() {
  state.historyDetailId = null;
  state.historyDetail = null;
  hideHistoryNotice();
  showHistoryListPane();
  try {
    const res = await window.cp.historyList();
    if (!res || !res.ok) {
      state.historyItems = [];
      els.historyCount.textContent = '';
      els.historyList.innerHTML = '';
      const e = document.createElement('div');
      e.className = 'history-empty';
      e.textContent = '加载失败：' + ((res && res.error) || '未知错误');
      els.historyList.appendChild(e);
      return;
    }
    state.historyItems = Array.isArray(res.items) ? res.items : [];
    renderHistoryList();
  } catch (e) {
    state.historyItems = [];
    els.historyCount.textContent = '';
    els.historyList.innerHTML = '';
    const el = document.createElement('div');
    el.className = 'history-empty';
    el.textContent = '加载失败：' + ((e && e.message) || String(e));
    els.historyList.appendChild(el);
  }
}
async function openHistoryDetail(id) {
  try {
    const res = await window.cp.historyGet(id);
    if (!res || !res.ok) {
      window.alert('打开记录失败：' + ((res && res.error) || '未知错误'));
      return;
    }
    state.historyDetailId = res.id;
    state.historyDetail = res.data || {};
    hideHistoryNotice();
    renderHistoryDetail();
    showHistoryDetailPane();
  } catch (e) {
    window.alert('打开记录失败：' + ((e && e.message) || String(e)));
  }
}
function renderHistoryDetail() {
  const data = state.historyDetail || {};
  const id = state.historyDetailId || '';
  const tr = Array.isArray(data.transcript) ? data.transcript : [];
  const qa = Array.isArray(data.qa) ? data.qa : [];
  els.historyDetailTitle.textContent = `${fmtDT(data.startedAt)} · ${id}`;
  const dur = fmtDuration(data.startedAt, data.endedAt);
  const scene = data.scene && typeof data.scene === 'object' ? data.scene : null;
  const sceneDims = scene ? [scene.company, scene.round, scene.direction].filter(Boolean).join(' / ') : '';
  const scenePart = scene && scene.name ? `场景 ${scene.name}${sceneDims ? '（' + sceneDims + '）' : ''} · ` : '';
  els.historyDetailMeta.textContent = `${scenePart}开始 ${fmtDT(data.startedAt)} · 结束 ${data.endedAt ? fmtDT(data.endedAt) : '—'}${dur ? ' · 时长 ' + dur : ''} · 转写 ${tr.length} 条 · 问答 ${qa.length} 条`;
  const body = els.historyDetailBody;
  body.innerHTML = '';
  const addSection = (title) => {
    const el = document.createElement('div');
    el.className = 'detail-section-title';
    el.textContent = title;
    body.appendChild(el);
  };
  addSection(`转写（${tr.length}）`);
  if (!tr.length) {
    const e = document.createElement('div');
    e.className = 'history-empty';
    e.textContent = '本场没有转写记录。';
    body.appendChild(e);
  }
  for (const u of tr) {
    const row = document.createElement('div');
    row.className = 'detail-row' + (u.role === 'candidate' ? ' me' : '');
    const t = document.createElement('span');
    t.className = 't';
    t.textContent = fmtClock(u.at);
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = u.role === 'candidate' ? '我' : (u.speaker ? `说话人${u.speaker}` : '面试官');
    const txt = document.createElement('span');
    txt.className = 'txt';
    txt.textContent = u.text || '';
    row.append(t, who, txt);
    body.appendChild(row);
  }
  addSection(`问答（${qa.length}）`);
  if (!qa.length) {
    const e = document.createElement('div');
    e.className = 'history-empty';
    e.textContent = '本场没有问答记录。';
    body.appendChild(e);
  }
  for (const q of qa) {
    const card = document.createElement('div');
    card.className = 'detail-qa';
    const qEl = document.createElement('div');
    qEl.className = 'q';
    qEl.textContent = q.question || '';
    const meta = document.createElement('div');
    meta.className = 'meta';
    const parts = [];
    if (q.resolved && q.resolved !== q.question) parts.push('理解为：' + q.resolved);
    if (q.anchor) parts.push('话题锚点：' + q.anchor);
    parts.push('来源：' + historySourceText(q));
    if (q.error) parts.push('错误：' + q.error);
    meta.textContent = parts.join(' · ');
    card.append(qEl, meta);
    const ans = document.createElement('div');
    ans.className = 'answer';
    ans.textContent = q.answer || '（无回答）';
    card.appendChild(ans);
    body.appendChild(card);
  }
  body.scrollTop = 0;
}
async function deleteHistoryItem(id) {
  const item = state.historyItems.find((x) => x.id === id);
  const label = item ? `${fmtDT(item.startedAt)}（转写 ${item.transcriptCount} 条 / 问答 ${item.qaCount} 条）` : id;
  if (!window.confirm(`确定删除该场面试记录吗？\n${label}\n将移入 Windows 回收站，可从回收站恢复。`)) return false;
  state.historyDeleting = true;
  try {
    const res = await window.cp.historyDelete(id);
    if (!res || !res.ok) {
      window.alert('删除失败：' + ((res && res.error) || '未知错误'));
      return false;
    }
    return true;
  } catch (e) {
    window.alert('删除失败：' + ((e && e.message) || String(e)));
    return false;
  } finally {
    state.historyDeleting = false;
  }
}
async function exportHistory(format) {
  if (!state.historyDetailId) return;
  els.historyExportMd.disabled = true;
  els.historyExportJson.disabled = true;
  try {
    const res = await window.cp.historyExport(state.historyDetailId, format);
    if (!res || !res.ok) showHistoryNotice('导出失败：' + ((res && res.error) || '未知错误'), true);
    else if (!res.canceled && res.path) showHistoryNotice('已导出：' + res.path, false);
  } catch (e) {
    showHistoryNotice('导出失败：' + ((e && e.message) || String(e)), true);
  } finally {
    els.historyExportMd.disabled = false;
    els.historyExportJson.disabled = false;
  }
}
els.historyRefresh.onclick = () => loadHistoryList();
els.historyBack.onclick = () => loadHistoryList();
els.historyExportMd.onclick = () => exportHistory('md');
els.historyExportJson.onclick = () => exportHistory('json');
els.historyDelete.onclick = async () => {
  if (!state.historyDetailId) return;
  els.historyDelete.disabled = true;
  try {
    const ok = await deleteHistoryItem(state.historyDetailId);
    if (ok) await loadHistoryList();
  } finally {
    els.historyDelete.disabled = false;
  }
};
window.cp.on('history:changed', () => {
  if (state.activeTab !== 'history' || state.historyDeleting) return;
  loadHistoryList();
});

// ---------- pinned questions ----------
function askPinned(it) {
  if (!state.started) return;
  state.pinnedMoreOpen = false;
  renderPinnedBar();
  window.cp.ask(it.question || it.id, 'manual');
}
async function unpinFromBar(it) {
  try {
    const res = await window.cp.pinnedRemove(it.id);
    if (res && res.ok) applyPinnedPayload(res);
    else if (res && res.error) window.alert(res.error);
  } catch (e) {
    window.alert('取消固定失败：' + ((e && e.message) || String(e)));
  }
}
function renderPinnedBar() {
  if (!els.pinnedBar) return;
  els.pinnedBar.innerHTML = '';
  const items = state.pinnedItems || [];
  if (!items.length) {
    state.pinnedMoreOpen = false;
    els.pinnedBar.classList.add('hidden');
    return;
  }
  els.pinnedBar.classList.remove('hidden');
  const label = document.createElement('span');
  label.className = 'pinned-label';
  label.textContent = '固定题';
  els.pinnedBar.appendChild(label);
  const chips = document.createElement('div');
  chips.className = 'pinned-chips';
  const DISPLAY_LIMIT = 3;
  const head = items.slice(0, DISPLAY_LIMIT);
  for (const it of head) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pinned-btn';
    b.textContent = it.question || it.id;
    b.title = '点击直接提问：' + (it.question || it.id);
    b.onclick = () => askPinned(it);
    chips.appendChild(b);
  }
  els.pinnedBar.appendChild(chips);
  const hidden = items.length - head.length;
  if (hidden > 0) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'pinned-more-btn';
    more.textContent = `更多固定题 (${hidden})`;
    more.title = `还有 ${hidden} 道固定题，点击展开全部`;
    more.onclick = (ev) => {
      ev.stopPropagation();
      state.pinnedMoreOpen = !state.pinnedMoreOpen;
      renderPinnedBar();
    };
    els.pinnedBar.appendChild(more);
    if (state.pinnedMoreOpen) {
      const panel = document.createElement('div');
      panel.className = 'pinned-more-panel';
      for (const it of items) {
        const row = document.createElement('div');
        row.className = 'pinned-more-row';
        const q = document.createElement('button');
        q.type = 'button';
        q.className = 'pinned-more-q';
        q.textContent = it.question || it.id;
        q.title = '点击直接提问：' + (it.question || it.id);
        q.onclick = () => askPinned(it);
        const unpin = document.createElement('button');
        unpin.type = 'button';
        unpin.className = 'pinned-more-unpin';
        unpin.textContent = '取消固定';
        unpin.onclick = async (ev) => { ev.stopPropagation(); await unpinFromBar(it); };
        row.append(q, unpin);
        panel.appendChild(row);
      }
      els.pinnedBar.appendChild(panel);
    }
  } else {
    state.pinnedMoreOpen = false;
  }
}
function applyPinnedPayload(res) {
  if (!res || !res.ok) return false;
  state.pinnedIds = Array.isArray(res.ids) ? res.ids : [];
  state.pinnedItems = Array.isArray(res.items) ? res.items : [];
  state.pinnedLoaded = true;
  if (els.kbPinnedCount) {
    els.kbPinnedCount.textContent = `固定 ${state.pinnedIds.length}`;
    els.kbPinnedCount.title = '在题库中点击「固定」可添加到提词对话框快捷条；固定数量不限';
  }
  if (els.kbOnlyPinned) els.kbOnlyPinned.classList.toggle('active', state.kbOnlyPinned);
  renderPinnedBar();
  refreshKbPinButtons();
  if (state.activeTab === 'kb' && state.kbEditing == null && state.kbOnlyPinned) renderKb();
  return true;
}
async function loadPinned() {
  try {
    if (!window.cp.pinnedList) return;
    const res = await window.cp.pinnedList();
    applyPinnedPayload(res);
  } catch {}
}
function refreshKbPinButtons() {
  document.querySelectorAll('.kb-pin-btn').forEach((btn) => {
    const pinned = state.pinnedIds.includes(btn.dataset.id);
    btn.classList.toggle('pinned', pinned);
    btn.textContent = pinned ? '已固定' : '固定';
    btn.title = pinned ? '取消固定' : '固定到提词对话框快捷条';
  });
}
async function togglePin(item) {
  const pinned = state.pinnedIds.includes(item.id);
  try {
    const res = pinned ? await window.cp.pinnedRemove(item.id) : await window.cp.pinnedAdd(item.id);
    if (!res || !res.ok) {
      window.alert((res && res.error) || '固定操作失败');
      return;
    }
    applyPinnedPayload(res);
    refreshKbPinButtons();
  } catch (e) {
    window.alert('固定操作失败：' + ((e && e.message) || String(e)));
  }
}

// ---------- scene presets ----------
function showSceneNotice(msg, isErr) {
  if (!els.sceneNotice) return;
  if (state.sceneNoticeTimer) { clearTimeout(state.sceneNoticeTimer); state.sceneNoticeTimer = null; }
  els.sceneNotice.textContent = msg;
  els.sceneNotice.classList.toggle('error', !!isErr);
  els.sceneNotice.classList.remove('hidden');
  state.sceneNoticeTimer = setTimeout(() => {
    state.sceneNoticeTimer = null;
    els.sceneNotice.classList.add('hidden');
  }, 5000);
}
function hideSceneNotice() {
  if (state.sceneNoticeTimer) { clearTimeout(state.sceneNoticeTimer); state.sceneNoticeTimer = null; }
  els.sceneNotice.classList.add('hidden');
  els.sceneNotice.textContent = '';
}
async function loadSceneKb() {
  try {
    state.sceneKbItems = await window.cp.kbList();
    state.sceneKbLoaded = true;
  } catch {
    state.sceneKbItems = [];
    state.sceneKbLoaded = false;
  }
}
async function loadSceneTab() {
  hideSceneNotice();
  await Promise.all([loadScenes(), loadSceneKb()]);
  renderScenes();
}
function renderScenes() {
  if (!els.sceneList) return;
  els.sceneNew.disabled = state.sceneLocked || state.started;
  els.sceneReload.disabled = false;
  if (els.sceneLockHint) {
    els.sceneLockHint.textContent = state.sceneLocked || state.started
      ? '面试进行中，场景已锁定，结束后可修改'
      : `共 ${state.sceneProfiles.length} 个预设`;
  }
  els.sceneList.innerHTML = '';
  if (!state.sceneLocked && state.sceneEditing === '__new__' && state.sceneNewDraft) {
    els.sceneList.appendChild(buildSceneEdit(state.sceneNewDraft, true));
  }
  for (const p of state.sceneProfiles) {
    const item = document.createElement('div');
    item.className = 'scene-item' + (p.id === state.sceneActiveId ? ' active' : '');
    const row = document.createElement('div');
    row.className = 'scene-row';
    const info = document.createElement('div');
    info.className = 'scene-info';
    const nameLine = document.createElement('div');
    nameLine.className = 'scene-name-line';
    const nm = document.createElement('span');
    nm.className = 'scene-name-text';
    nm.textContent = p.name || '（未命名）';
    nameLine.appendChild(nm);
    if (p.id === state.sceneActiveId) {
      const b = document.createElement('span');
      b.className = 'scene-badge';
      b.textContent = '当前';
      nameLine.appendChild(b);
    }
    const dims = document.createElement('div');
    dims.className = 'scene-dims-text';
    dims.textContent = `公司：${p.company || '不限'} · 轮次：${p.round || '不限'} · 方向：${p.direction || '不限'}`;
    const meta = document.createElement('div');
    meta.className = 'scene-meta';
    const stat = state.sceneStats[p.id] || { available: '-', total: '-' };
    const typesLabel = p.types && p.types.length ? p.types.map(typeLabel).join('/') : '全部题型';
    const extras = Array.isArray(p.extraItems) ? p.extraItems.length : 0;
    const dis = Array.isArray(p.disableIds) ? p.disableIds.length : 0;
    meta.textContent = `可用 ${stat.available}/${stat.total} 题 · 题型：${typesLabel}${dis ? ` · 停用 ${dis}` : ''}${extras ? ` · 专属 ${extras}` : ''}`;
    info.append(nameLine, dims, meta);
    const ops = document.createElement('div');
    ops.className = 'scene-ops';
    if (p.id !== state.sceneActiveId) {
      const useBtn = document.createElement('button');
      useBtn.textContent = '设为当前';
      useBtn.disabled = state.sceneLocked || state.started;
      useBtn.onclick = async (ev) => { ev.stopPropagation(); await setActiveScene(p.id, p.name); };
      ops.appendChild(useBtn);
    }
    const editBtn = document.createElement('button');
    editBtn.textContent = state.sceneEditing === p.id ? '收起' : '编辑';
    editBtn.disabled = state.sceneLocked || state.started;
    editBtn.onclick = (ev) => {
      ev.stopPropagation();
      if (state.sceneLocked || state.started) return;
      state.sceneEditing = state.sceneEditing === p.id ? null : p.id;
      renderScenes();
    };
    const delBtn = document.createElement('button');
    delBtn.className = 'danger';
    delBtn.textContent = '删除';
    delBtn.disabled = state.sceneLocked || state.started;
    delBtn.onclick = async (ev) => { ev.stopPropagation(); await deleteScene(p); };
    ops.append(editBtn, delBtn);
    row.append(info, ops);
    item.appendChild(row);
    if (!state.sceneLocked && !state.started && state.sceneEditing === p.id) {
      item.appendChild(buildSceneEdit(p, false));
    }
    els.sceneList.appendChild(item);
  }
  if (!state.sceneProfiles.length && state.sceneEditing !== '__new__') {
    const e = document.createElement('div');
    e.className = 'history-empty';
    e.textContent = '暂无场景预设。点击「＋新增」按公司、轮次、技术方向筛选匹配题目，也可以停用题目或添加场景专属题。';
    els.sceneList.appendChild(e);
  }
}
async function setActiveScene(id, name) {
  if (state.sceneLocked || state.started) {
    showSceneNotice('面试进行中，场景已锁定，结束后再切换', true);
    return;
  }
  try {
    const res = await window.cp.sceneSetActive(id);
    if (!res || !res.ok) {
      showSceneNotice('切换场景失败：' + ((res && res.error) || '未知错误'), true);
      return;
    }
    applyScenePayload(res);
    showSceneNotice(id ? `已选择场景：${name || ''}` : '已切换为全部题库', false);
    renderScenes();
  } catch (e) {
    showSceneNotice('切换场景失败：' + ((e && e.message) || String(e)), true);
  }
}
async function deleteScene(p) {
  if (state.sceneLocked || state.started) {
    showSceneNotice('面试进行中，场景已锁定，结束后再修改', true);
    return;
  }
  if (!window.confirm(`确定删除场景「${p.name}」吗？`)) return;
  try {
    const res = await window.cp.sceneDelete(p.id);
    if (!res || !res.ok) {
      showSceneNotice('删除失败：' + ((res && res.error) || '未知错误'), true);
      return;
    }
    if (state.sceneEditing === p.id) state.sceneEditing = null;
    applyScenePayload(res);
    showSceneNotice(`已删除场景：${p.name}`, false);
    renderScenes();
  } catch (e) {
    showSceneNotice('删除失败：' + ((e && e.message) || String(e)), true);
  }
}
function buildSceneEdit(p, isNew) {
  const wrap = document.createElement('div');
  wrap.className = 'scene-edit';
  const nameIn = document.createElement('input');
  nameIn.placeholder = '场景名称（必填，如：某公司 · 一面 · Java 后端）';
  nameIn.value = p.name || '';
  const dimRow = document.createElement('div');
  dimRow.className = 'scene-dim-row';
  const coIn = document.createElement('input');
  coIn.placeholder = '公司（留空=不限）'; coIn.value = p.company || '';
  const rdIn = document.createElement('input');
  rdIn.placeholder = '轮次（留空=不限）'; rdIn.value = p.round || '';
  const drIn = document.createElement('input');
  drIn.placeholder = '方向（留空=不限）'; drIn.value = p.direction || '';
  dimRow.append(coIn, rdIn, drIn);
  const typeRow = document.createElement('div');
  typeRow.className = 'scene-types-row';
  const typeTitle = document.createElement('span');
  typeTitle.textContent = '题型：';
  typeRow.appendChild(typeTitle);
  const selectedTypes = p.types && p.types.length ? p.types : KB_TYPE_OPTIONS.map((x) => x[0]);
  const typeCbs = [];
  for (const [val, label] of KB_TYPE_OPTIONS) {
    const lb = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.value = val;
    cb.checked = selectedTypes.includes(val);
    lb.append(cb, document.createTextNode(label));
    typeRow.appendChild(lb);
    typeCbs.push(cb);
  }
  const hint = document.createElement('div');
  hint.className = 'scene-dims-hint';
  hint.textContent = '题目按公司/轮次/方向匹配：维度内任一值匹配即可，维度间需同时满足；题目未设置的范围视为通用。';

  const disableDetails = document.createElement('details');
  disableDetails.className = 'scene-section';
  const disableSummary = document.createElement('summary');
  disableDetails.appendChild(disableSummary);
  const disableSearch = document.createElement('input');
  disableSearch.placeholder = '筛选题目 / id…';
  disableDetails.appendChild(disableSearch);
  const disableList = document.createElement('div');
  disableList.className = 'scene-kb-list';
  const disableIdsSet = new Set(Array.isArray(p.disableIds) ? p.disableIds : []);
  const disableCbs = [];
  const updateDisableSummary = () => {
    const n = disableCbs.filter((cb) => cb.checked).length;
    disableSummary.textContent = `停用题目（${n}）`;
  };
  const kbItems = state.sceneKbItems || [];
  for (const kbit of kbItems) {
    const lb = document.createElement('label');
    lb.className = 'scene-kb-row';
    lb.dataset.hay = [kbit.id, kbit.question, ...(kbit.variants || []), ...(kbit.tags || [])].join(' ').toLowerCase();
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.dataset.id = kbit.id;
    cb.checked = disableIdsSet.has(kbit.id);
    cb.onchange = updateDisableSummary;
    const sp = document.createElement('span');
    sp.textContent = `${kbit.question || '（无题目）'}${kbit.enabled === false ? '（已停用）' : ''}`;
    lb.append(cb, sp);
    disableList.appendChild(lb);
    disableCbs.push(cb);
  }
  if (!kbItems.length) {
    const e = document.createElement('div');
    e.className = 'dim';
    e.style.padding = '4px';
    e.textContent = '题库暂无可列出的题目。';
    disableList.appendChild(e);
  }
  disableSearch.addEventListener('input', () => {
    const f = disableSearch.value.trim().toLowerCase();
    for (const lb of disableList.querySelectorAll('.scene-kb-row')) {
      lb.classList.toggle('hidden', !!f && !lb.dataset.hay.includes(f));
    }
  });
  disableDetails.appendChild(disableList);
  updateDisableSummary();

  const extrasDetails = document.createElement('details');
  extrasDetails.className = 'scene-section';
  const extrasSummary = document.createElement('summary');
  extrasDetails.appendChild(extrasSummary);
  const extrasWrap = document.createElement('div');
  extrasWrap.className = 'scene-extras';
  const addExtraBtn = document.createElement('button');
  addExtraBtn.type = 'button';
  addExtraBtn.className = 'scene-add-extra';
  addExtraBtn.textContent = '＋添加专属题';
  const extraEditors = [];
  const updateExtraSummary = () => {
    extrasSummary.textContent = `场景专属题（${extraEditors.length}）`;
  };
  function addExtraEditor(extra) {
    const card = document.createElement('div');
    card.className = 'scene-extra-item';
    const head = document.createElement('div');
    head.className = 'scene-extra-head';
    const typeSel = document.createElement('select');
    for (const [val, label] of KB_TYPE_OPTIONS) {
      const o = document.createElement('option');
      o.value = val; o.textContent = label;
      typeSel.appendChild(o);
    }
    typeSel.value = extra.type || 'fixed';
    const rm = document.createElement('button');
    rm.type = 'button'; rm.textContent = '移除';
    head.append(typeSel, rm);
    const qIn = document.createElement('input');
    qIn.placeholder = '专属题目（必填）'; qIn.value = extra.question || '';
    const vIn = document.createElement('input');
    vIn.placeholder = '变体问法（用 | 分隔）'; vIn.value = (extra.variants || []).join(' | ');
    const tIn = document.createElement('input');
    tIn.placeholder = '标签（逗号分隔）'; tIn.value = (extra.tags || []).join(', ');
    const ansIn = document.createElement('textarea');
    ansIn.placeholder = '答案原文（非知识题必填）'; ansIn.value = extra.answer || '';
    const boundIn = document.createElement('textarea');
    boundIn.placeholder = '诚实边界（knowledge 类使用）'; boundIn.value = extra.boundary || '';
    const outIn = document.createElement('textarea');
    outIn.placeholder = '要点提纲（knowledge 类使用）'; outIn.value = extra.outline || '';
    const syncType = () => {
      const isK = typeSel.value === 'knowledge';
      ansIn.classList.toggle('hidden', isK);
      boundIn.classList.toggle('hidden', !isK);
      outIn.classList.toggle('hidden', !isK);
    };
    typeSel.onchange = syncType;
    syncType();
    card.append(head, qIn, vIn, tIn, ansIn, boundIn, outIn);
    const editor = {
      el: card,
      getValue: () => ({
        id: extra.id || undefined,
        type: typeSel.value,
        question: qIn.value.trim(),
        variants: vIn.value.split('|').map((x) => x.trim()).filter(Boolean),
        tags: tIn.value.split(/[,，]/).map((x) => x.trim()).filter(Boolean),
        answer: typeSel.value === 'knowledge' ? '' : ansIn.value,
        boundary: boundIn.value,
        outline: outIn.value,
        source: extra.source || 'scene',
      }),
      isEmpty: () => !qIn.value.trim() && !vIn.value.trim() && !tIn.value.trim() && !ansIn.value.trim() && !boundIn.value.trim() && !outIn.value.trim(),
    };
    rm.onclick = () => {
      const i = extraEditors.indexOf(editor);
      if (i >= 0) extraEditors.splice(i, 1);
      card.remove();
      updateExtraSummary();
    };
    extrasWrap.appendChild(card);
    extraEditors.push(editor);
    updateExtraSummary();
  }
  for (const ex of (Array.isArray(p.extraItems) ? p.extraItems : [])) addExtraEditor(ex);
  addExtraBtn.onclick = () => addExtraEditor({ type: 'fixed', question: '', variants: [], tags: [], answer: '', boundary: '', outline: '', source: 'manual' });
  extrasDetails.append(extrasWrap, addExtraBtn);
  updateExtraSummary();

  const ops = document.createElement('div');
  ops.className = 'ops';
  const save = document.createElement('button');
  save.className = 'save'; save.textContent = '保存';
  const cancel = document.createElement('button');
  cancel.textContent = '取消';
  ops.append(save, cancel);
  if (!isNew) {
    const del = document.createElement('button');
    del.className = 'del'; del.textContent = '删除';
    del.onclick = async () => { await deleteScene(p); };
    ops.appendChild(del);
  }
  save.onclick = async () => {
    const name = nameIn.value.trim();
    if (!name) { window.alert('请填写场景名称'); return; }
    const pickedTypes = typeCbs.filter((cb) => cb.checked).map((cb) => cb.value);
    if (!pickedTypes.length) { window.alert('至少选择一种题型'); return; }
    const types = pickedTypes.length === KB_TYPE_OPTIONS.length ? [] : KB_TYPE_OPTIONS.map((x) => x[0]).filter((k) => pickedTypes.includes(k));
    const disableIds = disableCbs.filter((cb) => cb.checked).map((cb) => cb.dataset.id);
    const extraItems = [];
    for (const ed of extraEditors) {
      const v = ed.getValue();
      if (ed.isEmpty()) continue;
      if (!v.question) { window.alert('场景专属题缺少题目'); return; }
      if (v.type !== 'knowledge' && !v.answer.trim()) {
        window.alert(`场景专属题「${v.question.slice(0, 20)}」缺少答案`);
        return;
      }
      extraItems.push(v);
    }
    const payload = {
      id: isNew ? undefined : p.id,
      name,
      company: coIn.value.trim(),
      round: rdIn.value.trim(),
      direction: drIn.value.trim(),
      types,
      disableIds,
      extraItems,
    };
    save.disabled = true;
    try {
      const res = await window.cp.sceneSave(payload);
      if (!res || !res.ok) {
        showSceneNotice('保存失败：' + ((res && res.error) || '未知错误'), true);
        return;
      }
      state.sceneEditing = null;
      state.sceneNewDraft = null;
      applyScenePayload(res);
      await loadSceneKb();
      renderScenes();
      showSceneNotice('已保存场景：' + ((res.profile && res.profile.name) || name), false);
    } catch (e) {
      showSceneNotice('保存失败：' + ((e && e.message) || String(e)), true);
    } finally {
      save.disabled = false;
    }
  };
  cancel.onclick = () => { state.sceneEditing = null; state.sceneNewDraft = null; renderScenes(); };
  wrap.append(nameIn, dimRow, typeRow, hint, disableDetails, extrasDetails, ops);
  return wrap;
}
els.sceneNew.onclick = () => {
  if (state.sceneLocked || state.started) { showSceneNotice('面试进行中，场景已锁定，结束后再新增', true); return; }
  hideSceneNotice();
  state.sceneEditing = '__new__';
  state.sceneNewDraft = { name: '', company: '', round: '', direction: '', types: [], disableIds: [], extraItems: [] };
  renderScenes();
  els.sceneList.scrollTop = 0;
};
els.sceneReload.onclick = async () => { await loadSceneTab(); };
els.startScene.onchange = async () => {
  if (state.started || state.starting) { renderStartScene(); return; }
  const val = els.startScene.value;
  const id = val === '__all__' ? null : val;
  els.startScene.disabled = true;
  try {
    const res = await window.cp.sceneSetActive(id);
    if (!res || !res.ok) {
      window.alert('切换场景失败：' + ((res && res.error) || '未知错误'));
      await loadScenes();
    } else {
      applyScenePayload(res);
    }
  } catch (e) {
    window.alert('切换场景失败：' + ((e && e.message) || String(e)));
    await loadScenes();
  } finally {
    renderStartScene();
    renderStartInfo();
  }
};
els.startSceneManage.onclick = () => showTab('scene');

// ---------- tabs & window buttons ----------
els.tabAsk.onclick = () => showTab('ask');
els.tabKb.onclick = () => showTab('kb');
els.tabScene.onclick = () => showTab('scene');
els.tabHistory.onclick = () => showTab('history');
function sendAsk() {
  if (!state.started) return;
  const text = els.input.value.trim();
  if (!text) return;
  window.cp.ask(text, 'manual');
  els.input.value = '';
}
els.askBtn.onclick = sendAsk;
els.input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); sendAsk(); }
});
els.btnStart.onclick = async () => {
  if (state.started || state.starting || !state.warmup.ready) return;
  state.starting = true;
  renderStartButton();
  renderStartScene();
  try {
    const res = await window.cp.startInterview();
    if (res && res.started) applyInterviewState(res);
    else if (res && res.warming) {
      state.warmup = { ready: false, warming: true, error: '' };
      renderStartButton();
    }
  } catch (e) {
    console.error('[start]', e);
  } finally {
    state.starting = false;
    renderStartButton();
    renderStartScene();
  }
};
els.btnEnd.onclick = async () => {
  if (!state.started) return;
  const hasContent = state.hist.length > 0 || cur.id > 0;
  if (hasContent && !window.confirm('确定结束本次面试吗？结束后将清空当前显示。')) return;
  els.btnEnd.disabled = true;
  try {
    const res = await window.cp.endInterview();
    if (res) applyInterviewState(res);
  } catch (e) {
    console.error('[end]', e);
  } finally {
    els.btnEnd.disabled = false;
  }
};
els.btnPause.onclick = () => { if (state.started) window.cp.togglePause(); };
els.btnHide.onclick = () => window.cp.hideWindow();
els.btnQuit.onclick = () => window.cp.quitApp();

// 背景透明度一键切换：开始页默认 不透明 1.0，开始面试后自动切换为 标准 0.68；◐ 可手动切换（不持久化）
const ALPHA_LEVELS = [0.68, 1.0];
const ALPHA_NAMES = ['标准', '不透明'];
let alphaIdx = 1;
function applyAlpha() {
  document.documentElement.style.setProperty('--panel-alpha', String(ALPHA_LEVELS[alphaIdx]));
  els.btnOpacity.title = `背景透明度：${ALPHA_NAMES[alphaIdx]}（点击切换）`;
}
function setAlpha(idx) {
  alphaIdx = ((idx % ALPHA_LEVELS.length) + ALPHA_LEVELS.length) % ALPHA_LEVELS.length;
  applyAlpha();
}
els.btnOpacity.onclick = () => {
  setAlpha(alphaIdx + 1);
};

// ---------- KB tab ----------
async function loadKb() {
  try { state.kbItems = await window.cp.kbList(); } catch { state.kbItems = []; }
  renderKb();
}

function renderKb() {
  const f = state.kbFilter.trim().toLowerCase();
  const items = state.kbItems.filter((it) => {
    if (state.kbOnlyPinned && !state.pinnedIds.includes(it.id)) return false;
    if (!f) return true;
    const hay = [it.question, ...(it.variants || []), ...(it.tags || []), it.source || ''].join(' ').toLowerCase();
    return hay.includes(f);
  });
  els.kbList.innerHTML = '';
  if (state.kbEditing === '__new__' && state.newDraft) {
    els.kbList.appendChild(buildEdit(state.newDraft, true));
  }
  for (const it of items) {
    const div = document.createElement('div');
    div.className = 'kb-item';
    const row = document.createElement('div');
    row.className = 'kb-row';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = it.enabled !== false;
    cb.title = '启用/停用';
    cb.onchange = async () => {
      await window.cp.kbSave({ ...it, enabled: cb.checked });
      await loadKb(); refreshState();
    };
    const qs = document.createElement('span');
    qs.className = 'kb-q';
    qs.textContent = it.question || '（无题目）';
    qs.onclick = () => { state.kbEditing = state.kbEditing === it.id ? null : it.id; renderKb(); };
    const tg = document.createElement('span');
    tg.className = 'kb-tags';
    tg.textContent = (it.tags || []).slice(0, 2).join('·');
    const sc = scopeText(it.scope);
    const scEl = document.createElement('span');
    scEl.className = 'kb-scope';
    if (sc) { scEl.textContent = '限 ' + sc; scEl.title = sc; }
    const pinned = state.pinnedIds.includes(it.id);
    const pinBtn = document.createElement('button');
    pinBtn.className = 'kb-pin-btn' + (pinned ? ' pinned' : '');
    pinBtn.dataset.id = it.id;
    pinBtn.textContent = pinned ? '已固定' : '固定';
    pinBtn.title = pinned ? '取消固定' : '固定到提词对话框快捷条';
    pinBtn.onclick = async (ev) => { ev.stopPropagation(); await togglePin(it); };
    row.append(cb, qs, scEl, pinBtn, tg);
    div.appendChild(row);
    if (state.kbEditing === it.id) div.appendChild(buildEdit(it, false));
    els.kbList.appendChild(div);
  }
  if (!items.length && state.kbEditing !== '__new__') {
    const e = document.createElement('div');
    e.className = 'kb-q dim';
    e.style.padding = '8px';
    e.textContent = state.kbOnlyPinned
      ? '暂无固定题目。取消「仅看固定」，或在题目右侧点击「固定」。'
      : '没有匹配的题目。先运行 node scripts/import-kb.js 导入材料，或点「＋新增」。';
    els.kbList.appendChild(e);
  }
}

const KB_TYPE_OPTIONS = [
  ['fixed', '固定口径'], ['project', '项目事实'], ['mix', '八股+项目'], ['knowledge', '知识题'],
];
function typeLabel(t) {
  const hit = KB_TYPE_OPTIONS.find((x) => x[0] === t);
  return hit ? hit[1] : (t || 'fixed');
}
function parseCsv(v) {
  return String(v || '').split(/[,，、;；\n]/).map((s) => s.trim()).filter(Boolean);
}
function scopeText(scope) {
  if (!scope || typeof scope !== 'object') return '';
  const parts = [];
  if (Array.isArray(scope.companies) && scope.companies.length) parts.push('公司:' + scope.companies.join('/'));
  if (Array.isArray(scope.rounds) && scope.rounds.length) parts.push('轮次:' + scope.rounds.join('/'));
  if (Array.isArray(scope.directions) && scope.directions.length) parts.push('方向:' + scope.directions.join('/'));
  return parts.join('；');
}

function buildEdit(it, isNew) {
  const wrap = document.createElement('div');
  wrap.className = 'kb-edit';
  const typeSel = document.createElement('select');
  typeSel.className = 'kb-type-select';
  for (const [val, label] of KB_TYPE_OPTIONS) {
    const opt = document.createElement('option');
    opt.value = val; opt.textContent = label;
    typeSel.appendChild(opt);
  }
  typeSel.value = it.type || 'fixed';
  typeSel.title = '题型';
  const qIn = document.createElement('input');
  qIn.value = it.question || ''; qIn.placeholder = '题目';
  const vIn = document.createElement('input');
  vIn.value = (it.variants || []).join(' | '); vIn.placeholder = '变体问法（用 | 分隔）';
  const tIn = document.createElement('input');
  tIn.value = (it.tags || []).join(', '); tIn.placeholder = '标签（逗号分隔）';
  const scopeWrap = document.createElement('div');
  scopeWrap.className = 'scene-dim-row';
  const scope = it.scope && typeof it.scope === 'object' ? it.scope : {};
  const scC = document.createElement('input');
  scC.value = (scope.companies || []).join(', '); scC.placeholder = '适用公司（留空=不限，逗号分隔）'; scC.title = '留空表示不限制公司；填写后只在匹配公司的场景中可用';
  const scR = document.createElement('input');
  scR.value = (scope.rounds || []).join(', '); scR.placeholder = '适用轮次（留空=不限）'; scR.title = '留空表示不限制轮次';
  const scD = document.createElement('input');
  scD.value = (scope.directions || []).join(', '); scD.placeholder = '适用方向（留空=不限）'; scD.title = '留空表示不限制技术方向';
  scopeWrap.append(scC, scR, scD);
  const aIn = document.createElement('textarea');
  aIn.className = 'ans'; aIn.value = it.answer || ''; aIn.placeholder = '答案原文（命中时直接展示；追问行格式：- 追问 1：问题 → 加答：答案）';
  const ops = document.createElement('div');
  ops.className = 'ops';
  const save = document.createElement('button');
  save.className = 'save'; save.textContent = '保存';
  save.onclick = async () => {
    const payload = {
      id: isNew ? undefined : it.id,
      type: typeSel.value,
      question: qIn.value.trim(),
      variants: vIn.value.split('|').map((s) => s.trim()).filter(Boolean),
      tags: tIn.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
      scope: { companies: parseCsv(scC.value), rounds: parseCsv(scR.value), directions: parseCsv(scD.value) },
      answer: aIn.value,
      source: it.source || 'manual',
      enabled: it.enabled !== false,
    };
    if (!payload.question) return;
    await window.cp.kbSave(payload);
    state.kbEditing = null; state.newDraft = null;
    await loadKb(); refreshState();
  };
  const cancel = document.createElement('button');
  cancel.textContent = '取消';
  cancel.onclick = () => { state.kbEditing = null; state.newDraft = null; renderKb(); };
  ops.append(save, cancel);
  if (!isNew) {
    const del = document.createElement('button');
    del.className = 'del'; del.textContent = '删除';
    del.onclick = async () => {
      if (!confirm('确定删除该题？')) return;
      await window.cp.kbDelete(it.id);
      state.kbEditing = null;
      await loadKb(); refreshState();
    };
    ops.appendChild(del);
  }
  wrap.append(typeSel, qIn, vIn, tIn, scopeWrap, aIn, ops);
  return wrap;
}

els.kbSearch.addEventListener('input', () => { state.kbFilter = els.kbSearch.value; renderKb(); });
els.kbNew.onclick = () => {
  state.newDraft = { type: 'fixed', question: '', variants: [], tags: [], scope: {}, answer: '', source: 'manual', enabled: true };
  state.kbEditing = '__new__';
  renderKb();
  els.kbList.scrollTop = 0;
};
els.kbReload.onclick = async () => { await window.cp.kbReload(); await loadKb(); refreshState(); };

els.kbOnlyPinned.onclick = () => {
  state.kbOnlyPinned = !state.kbOnlyPinned;
  els.kbOnlyPinned.classList.toggle('active', state.kbOnlyPinned);
  renderKb();
};
document.addEventListener('click', (e) => {
  if (!state.pinnedMoreOpen) return;
  const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
  if (els.pinnedBar && ((e.target && els.pinnedBar.contains(e.target)) || path.includes(els.pinnedBar))) return;
  state.pinnedMoreOpen = false;
  renderPinnedBar();
});

// ---------- init ----------
applyAlpha();
renderViews();
renderStartScene();
renderStartButton();
setDot('');
(async () => {
  await refreshState();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (window.cp.uiReady) window.cp.uiReady();
  }));
})();
