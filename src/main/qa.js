const fs = require('fs');
const path = require('path');
const { normalize } = require('./kb');
const { effectiveItems } = require('./scenes');
const { buildMessages, buildAnalystMessages, buildFusionMessages, buildKnowledgeMessages } = require('./prompts');
const { streamChat, chatOnce } = require('./llm');

// 拆复合问题：一句话里问多件事时按标点/连接词切成片段分别检索
function splitQuestion(q) {
  const parts = q
    .split(/[，。？！?!；;\n]|然后|接着|另外|以及|还有|顺便|之后再|再说说|再介绍|再讲/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4 && !/^(你好|嗯|那个|就是|好的|请问|ok|OK|呃|啊)+$/.test(s));
  if (parts.length <= 1) return [q];
  return [q, ...parts];
}

function parseJsonLoose(text) {
  if (!text) return null;
  const cleaned = String(text).replace(/```[a-zA-Z]*\s*/g, '').replace(/```/g, '').trim();
  const i = cleaned.indexOf('{');
  const j = cleaned.lastIndexOf('}');
  if (i < 0 || j <= i) return null;
  try { return JSON.parse(cleaned.slice(i, j + 1)); } catch { return null; }
}

class QA {
  constructor({ cfg, kb, session, factsPath, sceneStore }) {
    this.cfg = cfg;
    this.kb = kb;
    this.session = session;
    this.factsPath = factsPath;
    this.sceneStore = sceneStore || null;
    this.scene = null;
    this.emit = () => {};
    this.seq = 0;
    this.abort = null;
    this.lastAsked = null;
    this.recent = []; // 最近对话（含 面试官：/我：），供语境补全与 LLM 理解上下文
    this.anchor = { id: null, title: '', lastQ: '', lastA: '', at: 0 }; // 当前话题锚点
    this.docMap = [];
    this.docTitle = {};
    this._loadDocMap();
  }

  _loadDocMap() {
    try {
      const rel = (this.cfg.paths && this.cfg.paths.docMapFile) || 'data/docs-map.json';
      const p = path.isAbsolute(rel) ? rel : path.join(__dirname, '..', '..', rel);
      const j = JSON.parse(fs.readFileSync(p, 'utf8'));
      this.docMap = Array.isArray(j.docs) ? j.docs : [];
      this.docTitle = {};
      for (const d of this.docMap) if (d && d.id) this.docTitle[d.id] = d.title || d.id;
    } catch (e) {
      this.docMap = [];
      this.docTitle = {};
      console.error('[qa] docmap load error:', e.message);
    }
  }

  _docMapText() {
    if (!this.docMap.length) return '';
    return this.docMap.map((d) => `${d.id} | ${d.title || ''} | ${d.summary || ''}`).join('\n');
  }

  setEmitter(fn) { this.emit = fn; }

  endSession() {
    if (this.abort) { try { this.abort.abort(); } catch {} this.abort = null; }
    this.recent = [];
    this.anchor = { id: null, title: '', lastQ: '', lastA: '', at: 0 };
    this.lastAsked = null;
  }

  setScene(profile) {
    this.scene = profile ? JSON.parse(JSON.stringify(profile)) : null;
  }

  resetForSession(session, profile) {
    this.endSession();
    this.session = session;
    this.scene = profile ? JSON.parse(JSON.stringify(profile)) : null;
  }

  _activeItems() {
    return effectiveItems(this.kb.items, this.scene);
  }

  _activeMap(items) {
    const list = Array.isArray(items) ? items : this._activeItems();
    return new Map(list.map((it) => [it.id, it]));
  }

  addTranscript(text, role) {
    const line = role === 'candidate' ? `我：${text}` : `面试官：${text}`;
    this.recent.push(line);
    if (this.recent.length > 8) this.recent.shift();
  }

  // 取当前问题之前的最近对话（兼容手动输入未把当前句写入 recent 的情况）
  _recentBefore(q) {
    const arr = this.recent.slice();
    if (arr.length && arr[arr.length - 1] === `面试官：${q}`) arr.pop();
    return arr;
  }

  _facts() {
    try { return fs.readFileSync(this.factsPath, 'utf8'); } catch { return ''; }
  }

  // 题库原文中的「（内部，不照背）」备注不进 LLM 材料
  _cleanKbMaterial(answer) {
    return String(answer || '')
      .split('\n')
      .filter((l) => !/^\s*((数字)?口径(与)?来源（内部|口径来源（内部)/.test(l))
      .join('\n');
  }

  _setAnchor(docId, lastQ, lastA, kbTitle) {
    const ttl = (this.cfg.context && this.cfg.context.anchorTtlMs) || 240000;
    const fresh = this.anchor && this.anchor.id && (Date.now() - this.anchor.at < ttl);
    const id = docId || (fresh ? this.anchor.id : null);
    const title = docId ? (this.docTitle[docId] || docId)
      : (kbTitle || (fresh ? this.anchor.title : ''));
    this.anchor = {
      id,
      title: title || '',
      lastQ: String(lastQ || '').slice(0, 100),
      lastA: String(lastA || '').replace(/[#>*`\-]/g, '').replace(/\s+/g, ' ').slice(0, 90),
      at: Date.now(),
    };
  }

  _retrieve(q, activeItems) {
    const active = Array.isArray(activeItems) ? activeItems : this._activeItems();
    const t0 = Date.now();
    const thr = this.cfg.kb?.threshold ?? 2.0;
    const minCov = this.cfg.kb?.minCoverage ?? 0.4;
    const strongThr = this.cfg.kb?.strongThreshold ?? 20;
    const strongCov = this.cfg.kb?.strongMinCoverage ?? 0.3;
    const confidentScore = this.cfg.kb?.confidentScore ?? 30;
    const isHit = (c) => (c.coverage >= minCov && c.score >= thr) || (c.coverage >= strongCov && c.score >= strongThr);
    const parts = splitQuestion(q);
    // 复合问题优先按子片段顺序判定（先问先答），整句兜底
    const order = parts.length > 1 ? [...parts.keys()].slice(1).concat(0) : [0];
    const candMap = new Map();
    let primary = null;
    for (const idx of order) {
      const res = this.kb.search(parts[idx], 3, active);
      for (const c of res.candidates) {
        const prev = candMap.get(c.item.id);
        if (!prev || c.score > prev.score) candMap.set(c.item.id, c);
      }
      if (!primary) {
        const hitHere = res.candidates.filter(isHit).sort((a, b) => b.score - a.score);
        if (hitHere.length) primary = hitHere[0];
      }
    }
    if (primary) primary.confident = primary.exact > 0 || primary.score >= confidentScore;
    const all = [...candMap.values()].sort((a, b) => b.score - a.score);
    const cands = all.slice(0, 3).map((c) => ({
      id: c.item.id, question: c.item.question, score: Number(c.score.toFixed(2)),
      coverage: Number(c.coverage.toFixed(2)), tags: c.item.tags || [],
    }));
    return { primary, cands, bm25Ms: Date.now() - t0 };
  }

  // LLM 预分析（带文档地图/锚点/最近对话）：语境补全 + 锚点定位 + 是否题库
  async _analyze(q, signal) {
    const items = this._activeItems();
    if (!items.length) return null;
    const activeMap = this._activeMap(items);
    const ttl = (this.cfg.context && this.cfg.context.anchorTtlMs) || 240000;
    const anchorFresh = this.anchor && this.anchor.id && (Date.now() - this.anchor.at < ttl);
    let anchorText = '';
    if (anchorFresh) {
      anchorText = `锚点：${this.anchor.title || this.anchor.id}（${this.anchor.id}）`;
      if (this.anchor.lastQ) anchorText += `\n上一问：${this.anchor.lastQ}`;
      if (this.anchor.lastA) anchorText += `\n上一答摘要：${this.anchor.lastA}`;
    } else if (this.anchor && (this.anchor.lastQ || this.anchor.lastA)) {
      // 无文档锚点但刚问过一题：仍把上一问/上一答给出来（帮助理解"这个/它"）
      anchorText = `${this.anchor.title ? ('主题：' + this.anchor.title + '\n') : ''}上一问：${this.anchor.lastQ || ''}\n上一答摘要：${this.anchor.lastA || ''}`;
    }
    const recentForCtx = this._recentBefore(q).slice(-4);
    const ctx = {
      docMapText: this._docMapText(),
      anchorText,
      recentText: recentForCtx.join('\n'),
    };
    const raw = await chatOnce({
      llm: this.cfg.llm,
      messages: buildAnalystMessages(q, items, ctx),
      signal,
      maxTokens: 280,
      temperature: 0,
    });
    const j = parseJsonLoose(raw) || {};
    const kbId = typeof j.kb_id === 'string' ? j.kb_id : null;
    const item = kbId ? activeMap.get(kbId) : null;
    const belongs = j.belongs === true && !!item && item.enabled !== false;
    const anchorId = (typeof j.anchor === 'string' && this.docTitle[j.anchor]) ? j.anchor : null;
    const resolvedRaw = typeof j.resolved_question === 'string' ? j.resolved_question.trim() : '';
    return {
      belongs,
      kb_id: belongs ? kbId : null,
      confidence: Number(j.confidence) || 0,
      reason: String(j.reason || '').slice(0, 40),
      followup: j.followup === true,
      resolved_question: resolvedRaw ? resolvedRaw.slice(0, 120) : q,
      anchor: anchorId,
      anchorTitle: anchorId ? (this.docTitle[anchorId] || '') : '',
    };
  }

  // 把未直中/弱命中的新问法记为题库变体（下次 BM25 可直中）
  _addVariant(item, q) {
    const text = q.trim();
    if (text.length < 4 || text.length > 80) return false;
    const norm = normalize(text).replace(/\s+/g, '');
    const existing = [item.question || '', ...(item.variants || [])].map((s) => normalize(s).replace(/\s+/g, ''));
    if (existing.some((e) => e && (e === norm || e.includes(norm) || norm.includes(e)))) return false;
    const variants = [...(item.variants || []), text].slice(-12);
    const sceneExtra = !!(this.scene && this.sceneStore && Array.isArray(this.scene.extraItems) && this.scene.extraItems.some((e) => e && e.id === item.id));
    if (sceneExtra) {
      const updated = this.sceneStore.updateExtraItem(this.scene.id, item.id, { variants });
      if (updated) {
        const local = this.scene.extraItems.find((e) => e && e.id === item.id);
        if (local) local.variants = variants.slice();
        return true;
      }
    }
    this.kb.upsert({ ...item, variants });
    return true;
  }

  // 知识题（knowledge）：不展示题库原文，按 boundary + outline 现场生成
  async _knowledge({ id, question, item, signal, meta }) {
    const t0 = Date.now();
    this.emit('qa:kb-knowledge', Object.assign({ id, question, item }, meta || {}));
    let acc = '';
    try {
      const messages = buildKnowledgeMessages(question, item, this._facts());
      const full = await streamChat({
        llm: this.cfg.llm,
        messages,
        signal,
        onDelta: (d) => { acc += d; this.emit('qa:llm-delta', { id, delta: d, mode: 'knowledge' }); },
      });
      const ms = Date.now() - t0;
      const answer = (full || acc || '').trim();
      this.emit('qa:llm-done', { id, answer, ms, mode: 'knowledge' });
      this.session.addQA({
        question: (meta && meta.origQuestion) || question,
        resolved: (meta && meta.resolved) || undefined,
        anchor: (meta && meta.anchor) || undefined,
        source: 'knowledge', kbId: item.id, answer, ms, via: (meta && meta.via) || undefined,
      });
    } catch (e) {
      const ms = Date.now() - t0;
      const msg = e && e.name === 'AbortError' ? '中断或超时' : String((e && e.message) || e);
      this.emit('qa:llm-done', { id, answer: acc.trim(), error: msg, ms, mode: 'knowledge' });
      if (!acc.trim()) this.session.addQA({ question: (meta && meta.origQuestion) || question, source: 'miss', ms, error: msg });
    }
  }

  // 题库原文 + 事实 融合生成（流式）
  async _fusion({ id, question, item, signal }) {
    const t0 = Date.now();
    this.emit('qa:fusion-start', { id, kbId: item.id, question });
    let acc = '';
    try {
      const messages = buildFusionMessages(question, this._cleanKbMaterial(item.answer), this._facts());
      const full = await streamChat({
        llm: this.cfg.llm,
        messages,
        signal,
        onDelta: (d) => { acc += d; this.emit('qa:fusion-delta', { id, delta: d }); },
      });
      const ms = Date.now() - t0;
      const answer = (full || acc || '').trim();
      this.emit('qa:fusion-done', { id, answer, ms });
      this.session.addQA({ question, source: 'fusion', kbId: item.id, answer, ms });
    } catch (e) {
      const ms = Date.now() - t0;
      const msg = e && e.name === 'AbortError' ? '已中断或超时' : String((e && e.message) || e);
      this.emit('qa:fusion-done', { id, answer: acc.trim(), error: msg, ms });
    }
  }

  async ask(question, trigger = 'manual') {
    const q = (question || '').trim();
    if (!q) return;
    const norm = normalize(q).replace(/\s+/g, '');
    if (this.lastAsked && this.lastAsked.norm === norm && Date.now() - this.lastAsked.at < 12000) return;
    this.lastAsked = { norm, at: Date.now() };

    const id = ++this.seq;
    this.emit('qa:start', { id, question: q, trigger });
    if (this.abort) { try { this.abort.abort(); } catch {} this.abort = null; }

    const t0 = Date.now();
    const llmOk = !!(this.cfg.llm && this.cfg.llm.apiKey);
    const activeItems = this._activeItems();
    const activeMap = this._activeMap(activeItems);
    const { primary, cands, bm25Ms } = this._retrieve(q, activeItems);

    // Tier A：BM25 高置信直中（精确题面或高分）→ 原文即时展示，不花预分析时间
    if (primary && primary.confident) {
      // 知识题：不展示原文，直接走 LLM 生成
      if (primary.item.type === 'knowledge') {
        if (!llmOk) {
          this.emit('qa:miss', { id, question: q, candidates: cands, reason: 'no_llm', ms: bm25Ms });
          this.session.addQA({ question: q, source: 'miss', ms: bm25Ms });
          return;
        }
        const controller = new AbortController();
        this.abort = controller;
        const timer = setTimeout(() => { try { controller.abort(); } catch {} }, 30000);
        try {
          this._setAnchor(null, q, primary.item.outline || primary.item.question, primary.item.question);
          await this._knowledge({ id, question: q, item: primary.item, signal: controller.signal, meta: { origQuestion: q, score: Number(primary.score.toFixed(2)), candidates: cands, ms: bm25Ms, via: 'bm25' } });
        } finally { clearTimeout(timer); if (this.abort === controller) this.abort = null; }
        return;
      }
      this.emit('qa:kb', { id, question: q, item: primary.item, score: Number(primary.score.toFixed(2)), candidates: cands, ms: bm25Ms });
      this.session.addQA({ question: q, source: 'kb', kbId: primary.item.id, score: primary.score, ms: bm25Ms });
      this._setAnchor(null, q, primary.item.answer, primary.item.question);
      if (!llmOk) return;
      const controller = new AbortController();
      this.abort = controller;
      const timer = setTimeout(() => { try { controller.abort(); } catch {} }, 30000);
      try { await this._fusion({ id, question: q, item: primary.item, signal: controller.signal }); }
      finally { clearTimeout(timer); if (this.abort === controller) this.abort = null; }
      return;
    }

    // 无 LLM Key：保持旧行为（BM25 弱命中照常展示，未命中提示）；知识题无 Key 无法生成，按未命中处理
    if (!llmOk) {
      if (primary && primary.item.type !== 'knowledge') {
        this.emit('qa:kb', { id, question: q, item: primary.item, score: Number(primary.score.toFixed(2)), candidates: cands, ms: bm25Ms, via: 'bm25' });
        this.session.addQA({ question: q, source: 'kb', kbId: primary.item.id, score: primary.score, ms: bm25Ms });
      } else {
        this.emit('qa:miss', { id, question: q, candidates: cands, reason: 'no_llm', ms: bm25Ms });
        this.session.addQA({ question: q, source: 'miss', ms: bm25Ms });
      }
      return;
    }

    const controller = new AbortController();
    this.abort = controller;
    const timer = setTimeout(() => { try { controller.abort(); } catch {} }, 40000);
    try {
      // Tier B：BM25 未命中或弱命中 → LLM 预分析（语境补全 + 锚点 + 是否题库）
      this.emit('qa:analyze', { id, question: q, candidates: cands, bm25Hit: !!primary, bm25Top: primary ? primary.item.id : null, ms: bm25Ms });
      let analysis = null;
      try {
        analysis = await this._analyze(q, controller.signal);
      } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        analysis = null;
      }

      // 预分析调用本身失败（网络等）：退回 BM25 弱命中结果，避免什么都没显示
      if (analysis === null && primary) {
        if (primary.item.type === 'knowledge') {
          this._setAnchor(null, q, primary.item.outline || primary.item.question, primary.item.question);
          await this._knowledge({ id, question: q, item: primary.item, signal: controller.signal, meta: { origQuestion: q, score: Number(primary.score.toFixed(2)), candidates: cands, ms: bm25Ms, via: 'bm25-fallback' } });
          return;
        }
        this.emit('qa:kb', { id, question: q, item: primary.item, score: Number(primary.score.toFixed(2)), candidates: cands, ms: bm25Ms, via: 'bm25-fallback' });
        this.session.addQA({ question: q, source: 'kb', kbId: primary.item.id, score: primary.score, ms: bm25Ms, via: 'bm25-fallback' });
        this._setAnchor(null, q, primary.item.answer, primary.item.question);
        await this._fusion({ id, question: q, item: primary.item, signal: controller.signal });
        return;
      }

      const resolved = analysis && analysis.resolved_question ? analysis.resolved_question : q;
      const anchorId = analysis ? analysis.anchor : null;
      const anchorTitle = analysis ? analysis.anchorTitle : '';
      if (analysis) {
        this.emit('qa:resolved', {
          id, resolved, followup: !!analysis.followup,
          anchor: anchorId, anchorTitle,
        });
      }

      // 归属判定：优先 LLM；否则用补全后的完整问题再跑一次 BM25
      let aiItem = analysis && analysis.belongs ? activeMap.get(analysis.kb_id) : null;
      let via = 'ai-analyze';
      if (!aiItem && resolved && resolved !== q) {
        const r2 = this._retrieve(resolved, activeItems);
        if (r2.primary && r2.primary.confident) {
          aiItem = r2.primary.item;
          via = 'resolved-bm25';
        }
      }

      if (aiItem) {
        const added = this._addVariant(aiItem, q);
        if (added) this.emit('kb:changed', { id: aiItem.id });
        const ms = Date.now() - t0;
        if (aiItem.type === 'knowledge') {
          this._setAnchor(anchorId, resolved, aiItem.outline || aiItem.question, aiItem.question);
          await this._knowledge({
            id, question: resolved, item: aiItem, signal: controller.signal,
            meta: {
              origQuestion: q, resolved: resolved !== q ? resolved : null,
              followup: !!(analysis && analysis.followup),
              anchor: anchorId, anchorTitle, analysis, addedVariant: added,
              candidates: cands, ms, via,
            },
          });
          return;
        }
        const fixedWrong = primary && primary.item.id !== aiItem.id;
        this.emit('qa:kb-ai', {
          id, question: q, resolved: resolved !== q ? resolved : null,
          followup: !!(analysis && analysis.followup),
          anchor: anchorId, anchorTitle,
          item: aiItem, analysis, addedVariant: added,
          bm25Top: primary ? primary.item.id : null, corrected: !!fixedWrong, candidates: cands, ms,
        });
        this.session.addQA({
          question: q, resolved: resolved !== q ? resolved : undefined, anchor: anchorId || undefined,
          source: 'kb', kbId: aiItem.id, ms, via,
        });
        this._setAnchor(anchorId, resolved, aiItem.answer, aiItem.question);
        await this._fusion({ id, question: resolved, item: aiItem, signal: controller.signal });
        return;
      }

      // 不属于题库（或预分析判否）→ 事实材料 + LLM 自由生成（用补全后的问题）
      this.emit('qa:llm-start', { id, question: q, resolved: resolved !== q ? resolved : null, candidates: cands, ms: Date.now() - t0 });
      let acc = '';
      try {
        const messages = buildMessages(resolved, this._facts(), this._recentBefore(q));
        const full = await streamChat({
          llm: this.cfg.llm,
          messages,
          signal: controller.signal,
          onDelta: (d) => { acc += d; this.emit('qa:llm-delta', { id, delta: d }); },
        });
        const answer = (full || acc || '').trim();
        const ms = Date.now() - t0;
        this.emit('qa:llm-done', { id, answer, ms });
        this.session.addQA({
          question: q, resolved: resolved !== q ? resolved : undefined, anchor: anchorId || undefined,
          source: 'llm', answer, ms,
        });
        this._setAnchor(anchorId, resolved, answer, '');
      } catch (e) {
        const ms = Date.now() - t0;
        const msg = e && e.name === 'AbortError' ? 'LLM 超时或已中断' : String((e && e.message) || e);
        this.emit('qa:llm-done', { id, answer: acc.trim(), error: msg, ms });
        if (!acc.trim()) this.session.addQA({ question: q, source: 'miss', ms, error: msg });
      }
    } catch (e) {
      const ms = Date.now() - t0;
      const msg = e && e.name === 'AbortError' ? 'LLM 超时或已中断' : String((e && e.message) || e);
      this.emit('qa:miss', { id, question: q, candidates: cands, reason: msg, ms });
      this.session.addQA({ question: q, source: 'miss', ms, error: msg });
    } finally {
      clearTimeout(timer);
      if (this.abort === controller) this.abort = null;
    }
  }
}

module.exports = { QA, splitQuestion };
