const $ = (id) => document.getElementById(id);
const els = {
  dot: $('dot'), tabAsk: $('tab-ask'), tabKb: $('tab-kb'), tabHistory: $('tab-history'),
  viewStart: $('view-start'), viewAsk: $('view-ask'), viewKb: $('view-kb'), viewHistory: $('view-history'),
  inputbar: $('inputbar'),
  btnStart: $('btn-start'), btnEnd: $('btn-end'),
  btnPause: $('btn-pause'), btnHide: $('btn-hide'), btnQuit: $('btn-quit'), btnOpacity: $('btn-opacity'),
  startStatus: $('start-status'), startCloudTip: $('start-cloud-tip'), startWarmup: $('start-warmup'),
  transcript: $('transcript'), hist: $('hist'), liveText: $('live-text'),
  qaEmpty: $('qa-empty'), qaBody: $('qa-body'), badge: $('badge'), qtime: $('qtime'),
  question: $('question'), resolvedLine: $('resolved-line'), answer: $('answer'), cands: $('cands'),
  fusionWrap: $('fusion-wrap'), fusionBadge: $('fusion-badge'), fusionTime: $('fusion-time'), fusionAnswer: $('fusion-answer'),
  kbSearch: $('kb-search'), kbNew: $('kb-new'), kbReload: $('kb-reload'), kbList: $('kb-list'),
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
};

function renderViews() {
  const tab = state.activeTab;
  els.tabAsk.classList.toggle('active', tab === 'ask');
  els.tabKb.classList.toggle('active', tab === 'kb');
  els.tabHistory.classList.toggle('active', tab === 'history');
  els.viewKb.classList.toggle('hidden', tab !== 'kb');
  els.viewHistory.classList.toggle('hidden', tab !== 'history');
  els.viewStart.classList.toggle('hidden', !(tab === 'ask' && !state.started));
  els.viewAsk.classList.toggle('hidden', !(tab === 'ask' && state.started));
  els.inputbar.classList.toggle('hidden', !(tab === 'ask' && state.started));
  els.btnPause.classList.toggle('hidden', !state.started);
  els.btnEnd.classList.toggle('hidden', !state.started);
}

function showTab(t) {
  state.activeTab = t === 'kb' ? 'kb' : (t === 'history' ? 'history' : 'ask');
  renderViews();
  if (state.activeTab === 'kb') loadKb();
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
  els.statLeft.textContent = `${cap} · 题库 ${st.kbEnabled ?? '-'}/${st.kbTotal ?? '-'} · LLM ${st.llmConfigured ? st.llmModel : '未配Key'} · ASR ${engLabel}`;
  const hk = st.hotkeys || {};
  els.statRight.textContent = `${hk.toggle || 'Alt+Q'} 显隐 · ${hk.ask || 'Alt+H'} 提问 · ${hk.pause || 'Alt+Z'} 暂停`;
}

function renderStartInfo() {
  if (!els.startStatus) return;
  const st = state.appState || {};
  const eng = state.asrEngine || {};
  const kbText = `题库 ${st.kbEnabled ?? '-'}/${st.kbTotal ?? '-'}`;
  const llmText = st.llmConfigured ? `LLM ${st.llmModel || '已配置'}` : 'LLM 未配置 Key（仅题库直中可用）';
  const asrText = `ASR ${eng.mode === 'cloud' ? '云端' : (eng.cloudEnabled ? '云端优先（本地兜底）' : '本地')}`;
  els.startStatus.textContent = `${kbText} · ${llmText} · ${asrText}`;
  els.startCloudTip.classList.toggle('hidden', !eng.cloudEnabled);
  renderStartButton();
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
    state.appState = await window.cp.getState();
    if (state.appState && state.appState.asrEngine) state.asrEngine = state.appState.asrEngine;
    if (state.appState) {
      state.warmup = {
        ready: !!state.appState.modelsReady,
        warming: !!state.appState.modelsWarming,
        error: state.appState.modelsError || '',
        phase: '',
      };
    }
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
    meta.textContent = `转写 ${item.transcriptCount} 条 · 问答 ${item.qaCount} 条${dur ? ` · 时长 ${dur}` : ''}`;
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
  els.historyDetailMeta.textContent = `开始 ${fmtDT(data.startedAt)} · 结束 ${data.endedAt ? fmtDT(data.endedAt) : '—'}${dur ? ' · 时长 ' + dur : ''} · 转写 ${tr.length} 条 · 问答 ${qa.length} 条`;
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

// ---------- tabs & window buttons ----------
els.tabAsk.onclick = () => showTab('ask');
els.tabKb.onclick = () => showTab('kb');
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
    row.append(cb, qs, tg);
    div.appendChild(row);
    if (state.kbEditing === it.id) div.appendChild(buildEdit(it, false));
    els.kbList.appendChild(div);
  }
  if (!items.length && state.kbEditing !== '__new__') {
    const e = document.createElement('div');
    e.className = 'kb-q dim';
    e.style.padding = '8px';
    e.textContent = '没有匹配的题目。先运行 node scripts/import-kb.js 导入材料，或点「＋新增」。';
    els.kbList.appendChild(e);
  }
}

function buildEdit(it, isNew) {
  const wrap = document.createElement('div');
  wrap.className = 'kb-edit';
  const qIn = document.createElement('input');
  qIn.value = it.question || ''; qIn.placeholder = '题目';
  const vIn = document.createElement('input');
  vIn.value = (it.variants || []).join(' | '); vIn.placeholder = '变体问法（用 | 分隔）';
  const tIn = document.createElement('input');
  tIn.value = (it.tags || []).join(', '); tIn.placeholder = '标签（逗号分隔）';
  const aIn = document.createElement('textarea');
  aIn.className = 'ans'; aIn.value = it.answer || ''; aIn.placeholder = '答案原文（命中时直接展示；追问行格式：- 追问 1：问题 → 加答：答案）';
  const ops = document.createElement('div');
  ops.className = 'ops';
  const save = document.createElement('button');
  save.className = 'save'; save.textContent = '保存';
  save.onclick = async () => {
    const payload = {
      id: isNew ? undefined : it.id,
      question: qIn.value.trim(),
      variants: vIn.value.split('|').map((s) => s.trim()).filter(Boolean),
      tags: tIn.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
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
  wrap.append(qIn, vIn, tIn, aIn, ops);
  return wrap;
}

els.kbSearch.addEventListener('input', () => { state.kbFilter = els.kbSearch.value; renderKb(); });
els.kbNew.onclick = () => {
  state.newDraft = { question: '', variants: [], tags: [], answer: '', source: 'manual', enabled: true };
  state.kbEditing = '__new__';
  renderKb();
  els.kbList.scrollTop = 0;
};
els.kbReload.onclick = async () => { await window.cp.kbReload(); await loadKb(); refreshState(); };

// ---------- init ----------
applyAlpha();
renderViews();
renderStartButton();
setDot('');
(async () => {
  await refreshState();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (window.cp.uiReady) window.cp.uiReady();
  }));
})();
