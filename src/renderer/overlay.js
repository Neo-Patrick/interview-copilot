const $ = (id) => document.getElementById(id);
const els = {
  dot: $('dot'), tabAsk: $('tab-ask'), tabKb: $('tab-kb'),
  viewAsk: $('view-ask'), viewKb: $('view-kb'),
  btnPause: $('btn-pause'), btnHide: $('btn-hide'), btnQuit: $('btn-quit'), btnOpacity: $('btn-opacity'),
  transcript: $('transcript'), hist: $('hist'), liveText: $('live-text'),
  qaEmpty: $('qa-empty'), qaBody: $('qa-body'), badge: $('badge'), qtime: $('qtime'),
  question: $('question'), resolvedLine: $('resolved-line'), answer: $('answer'), cands: $('cands'),
  fusionWrap: $('fusion-wrap'), fusionBadge: $('fusion-badge'), fusionTime: $('fusion-time'), fusionAnswer: $('fusion-answer'),
  kbSearch: $('kb-search'), kbNew: $('kb-new'), kbReload: $('kb-reload'), kbList: $('kb-list'),
  input: $('ask-input'), askBtn: $('ask-btn'),
  statLeft: $('stat-left'), statRight: $('stat-right'),
};

const state = {
  hist: [],
  captureState: 'init',
  captureText: '等待开始…',
  kbItems: [],
  kbFilter: '',
  kbEditing: null,
  newDraft: null,
  appState: null,
  asrEngine: { mode: 'local', cloudEnabled: false, detail: '' },
  paused: false,
};

function showTab(t) {
  const ask = t === 'ask';
  els.viewAsk.classList.toggle('hidden', !ask);
  els.viewKb.classList.toggle('hidden', ask);
  els.tabAsk.classList.toggle('active', ask);
  els.tabKb.classList.toggle('active', !ask);
  if (!ask) loadKb();
}

function setDot(kind) {
  els.dot.className = 'dot' + (kind ? ' ' + kind : '');
}

function renderStatus() {
  const st = state.appState || {};
  const cap = state.captureState === 'live' ? '收音中' : (state.captureState === 'paused' ? '已暂停' : state.captureText);
  const eng = state.asrEngine || {};
  const engLabel = eng.mode === 'cloud' ? '云端' : (eng.cloudEnabled ? '本地兜底' : '本地');
  els.statLeft.textContent = `${cap} · 题库 ${st.kbEnabled ?? '-'}/${st.kbTotal ?? '-'} · LLM ${st.llmConfigured ? st.llmModel : '未配Key'} · ASR ${engLabel}`;
  const hk = st.hotkeys || {};
  els.statRight.textContent = `${hk.toggle || 'Alt+Q'} 显隐 · ${hk.ask || 'Alt+H'} 提问 · ${hk.pause || 'Alt+P'} 暂停`;
}

async function refreshState() {
  try {
    state.appState = await window.cp.getState();
    if (state.appState && state.appState.asrEngine) state.asrEngine = state.appState.asrEngine;
    if (state.appState && state.appState.paused) {
      state.paused = true;
      els.btnPause.textContent = '▶';
      window.updateCaptureStatus('paused');
    }
  } catch {}
  renderStatus();
}

window.cp.on('asr:engine', (d) => {
  if (!d) return;
  state.asrEngine = d;
  renderStatus();
});

window.updateCaptureStatus = (st, detail) => {
  if (state.paused && st === 'live') { renderStatus(); return; }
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
  if (d.text) setLive(d.text, true);
});
window.cp.on('asr:final', (d) => {
  pushFinal(d.text, d.speaker, d.role);
  setLive('…', false);
});
window.cp.on('asr:no-question', () => {});
window.cp.on('asr:error', (d) => { state.captureState = 'error'; state.captureText = 'ASR 错误'; setDot('error'); renderStatus(); });
window.cp.on('asr:state', (d) => {
  state.paused = !!d.paused;
  els.btnPause.textContent = state.paused ? '▶' : '⏸';
  if (state.paused) window.updateCaptureStatus('paused');
  else { window.updateCaptureStatus('live'); renderStatus(); }
});
window.cp.on('ui:focus-input', () => {
  showTab('ask');
  els.input.focus();
  els.input.select();
});

// ---------- input ----------
function sendAsk() {
  const text = els.input.value.trim();
  if (!text) return;
  window.cp.ask(text, 'manual');
  els.input.value = '';
}
els.askBtn.onclick = sendAsk;
els.input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); sendAsk(); }
});

// ---------- tabs & window buttons ----------
els.tabAsk.onclick = () => showTab('ask');
els.tabKb.onclick = () => showTab('kb');
els.btnPause.onclick = () => window.cp.togglePause();
els.btnHide.onclick = () => window.cp.hideWindow();
els.btnQuit.onclick = () => window.cp.quitApp();

// 背景透明度一键切换：标准 0.68 ↔ 不透明 1.0（每次启动默认标准）
const ALPHA_LEVELS = [0.68, 1.0];
const ALPHA_NAMES = ['标准', '不透明'];
let alphaIdx = 0;
function applyAlpha() {
  document.documentElement.style.setProperty('--panel-alpha', String(ALPHA_LEVELS[alphaIdx]));
  els.btnOpacity.title = `背景透明度：${ALPHA_NAMES[alphaIdx]}（点击切换）`;
}
els.btnOpacity.onclick = () => {
  alphaIdx = (alphaIdx + 1) % ALPHA_LEVELS.length;
  applyAlpha();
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
refreshState();
setDot('');
