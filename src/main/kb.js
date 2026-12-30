const fs = require('fs');
const path = require('path');
const { normalizeScope } = require('./scenes');

const normalize = (s) => (s || '').normalize('NFKC').toLowerCase();

// 查询侧停用词（仅过滤通用疑问 bigram，避免"怎么用的"跨题误命中）
const STOP_QUERY = new Set([
  '怎么', '么用', '用的', '什么', '么是', '你们', '我们', '多少', '自己',
]);

// CJK 按 bigram，拉丁/数字/技术符号按词
function tokenize(s) {
  const norm = normalize(s);
  const tokens = [];
  const re = /[a-z0-9+#][a-z0-9+#._-]*|[\u4e00-\u9fff]+/g;
  let m;
  while ((m = re.exec(norm))) {
    const seg = m[0];
    if (/^[a-z0-9+#]/.test(seg)) {
      tokens.push(seg);
      const parts = seg.split(/[._-]+/);
      if (parts.length > 1) parts.forEach((p) => p && tokens.push(p));
    } else {
      const chars = [...seg];
      if (chars.length === 1) tokens.push(seg);
      else for (let i = 0; i < chars.length - 1; i++) tokens.push(chars[i] + chars[i + 1]);
    }
  }
  return tokens;
}

// 查询清洗：折叠 ASR 常见的单字叠字（"请请你"→"请你"）
function cleanQuery(s) {
  return normalize(s).replace(/([\u4e00-\u9fff])\1+/g, '$1');
}

class KB {
  constructor(filePath) {
    this.filePath = filePath;
    this.items = [];
    this._scopedCache = new Map();
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        this.items = Array.isArray(raw.items) ? raw.items : [];
      } else {
        this.items = [];
      }
    } catch (e) {
      console.error('[kb] load error:', e.message);
      this.items = [];
    }
    this._index = null;
    this._scopedCache = new Map();
  }

  save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify({ version: 2, updatedAt: new Date().toISOString(), items: this.items }, null, 2), 'utf8');
  }

  list() {
    return this.items.map((it) => ({ ...it }));
  }

  getById(id) {
    return this.items.find((x) => x.id === id) || null;
  }

  upsert(item) {
    if (!item.id) item.id = 'kb-' + Date.now().toString(36);
    const idx = this.items.findIndex((x) => x.id === item.id);
    const rec = {
      id: item.id,
      type: item.type || 'fixed',
      question: item.question || '',
      variants: Array.isArray(item.variants) ? item.variants : [],
      answer: item.answer || '',
      tags: Array.isArray(item.tags) ? item.tags : [],
      source: item.source || 'manual',
      enabled: item.enabled !== false,
      updatedAt: new Date().toISOString(),
    };
    if (item.scope !== undefined) rec.scope = normalizeScope(item.scope);
    if (Array.isArray(item.factsRef)) rec.factsRef = item.factsRef;
    if (Array.isArray(item.numbersUsed)) rec.numbersUsed = item.numbersUsed;
    if (item.boundary !== undefined) rec.boundary = item.boundary;
    if (item.outline !== undefined) rec.outline = item.outline;
    if (idx >= 0) this.items[idx] = { ...this.items[idx], ...rec };
    else this.items.push(rec);
    this.save();
    this._index = null;
    this._scopedCache = new Map();
    return rec;
  }

  remove(id) {
    const n = this.items.length;
    this.items = this.items.filter((x) => x.id !== id);
    if (this.items.length !== n) {
      this.save();
      this._index = null;
      this._scopedCache = new Map();
      return true;
    }
    return false;
  }

  _buildIndex(items) {
    const docs = [];
    const source = Array.isArray(items) ? items : this.items;
    for (const it of source) {
      if (!it || it.enabled === false) continue;
      // 题面/变体/标签加权（重复 2 次），答案全文权重 1
      const field =
        `${it.question || ''} ${it.question || ''} ` +
        `${(it.variants || []).join(' ')} ${(it.variants || []).join(' ')} ` +
        `${(it.tags || []).join(' ')} ${(it.tags || []).join(' ')} ` +
        `${it.answer || ''}`;
      const tf = new Map();
      for (const t of tokenize(field)) tf.set(t, (tf.get(t) || 0) + 1);
      let len = 0;
      for (const v of tf.values()) len += v;
      docs.push({ item: it, tf, len, qNorm: normalize(`${it.question || ''} ${(it.variants || []).join(' ')}`) });
    }
    const df = new Map();
    let totalLen = 0;
    for (const d of docs) {
      totalLen += d.len;
      for (const t of d.tf.keys()) df.set(t, (df.get(t) || 0) + 1);
    }
    return { docs, df, avgdl: docs.length ? totalLen / docs.length : 1, N: docs.length };
  }

  _getIndex(items) {
    if (!Array.isArray(items)) {
      if (!this._index) this._index = this._buildIndex(this.items);
      return this._index;
    }
    const list = items.filter((it) => it && it.enabled !== false);
    const key = list
      .map((it) => [it.id, it.updatedAt || '', it.type || '', it.question || '', (it.variants || []).join('|'), (it.answer || '').length, it.enabled === false ? '0' : '1'].join('\u0002'))
      .join('\u0001');
    if (!this._scopedCache) this._scopedCache = new Map();
    let idx = this._scopedCache.get(key);
    if (!idx) {
      idx = this._buildIndex(list);
      if (this._scopedCache.size >= 8) this._scopedCache.clear();
      this._scopedCache.set(key, idx);
    }
    return idx;
  }

  search(query, topN = 3, items) {
    const { docs, df, avgdl, N } = this._getIndex(items);
    if (!N) return { best: null, candidates: [] };
    const cleaned = cleanQuery(query);
    const qNorm = cleaned;
    const qTokens = tokenize(cleaned);
    let uniq = [...new Set(qTokens)].filter((t) => !STOP_QUERY.has(t));
    if (!uniq.length) uniq = [...new Set(qTokens)];
    if (!uniq.length) return { best: null, candidates: [] };
    const k1 = 1.2, b = 0.75;
    const idfOf = (t) => {
      const dfReq = df.get(t) || 0;
      return Math.log(1 + (N - dfReq + 0.5) / (dfReq + 0.5));
    };
    let totalIdf = 0;
    for (const t of uniq) totalIdf += idfOf(t);
    const scored = [];
    for (const d of docs) {
      let score = 0;
      let matched = 0;
      let matchedIdf = 0;
      for (const t of uniq) {
        const f = d.tf.get(t) || 0;
        if (!f) continue;
        matched++;
        const idf = idfOf(t);
        matchedIdf += idf;
        score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / avgdl)));
      }
      if (!score) continue;
      const rawCoverage = matched / uniq.length;
      const coverage = totalIdf > 0 ? matchedIdf / totalIdf : 0; // idf 加权覆盖率：稀有词权重大
      // 题面直接包含关系加分
      let exact = 0;
      const itemQ = normalize(d.item.question || '');
      if (itemQ && (qNorm.includes(itemQ) || d.qNorm.includes(qNorm))) exact = 6;
      const final = score * (0.5 + coverage) + exact + coverage * 2.5;
      scored.push({ item: d.item, score: final, bm25: score, coverage, rawCoverage, exact });
    }
    scored.sort((a, b2) => b2.score - a.score);
    const candidates = scored.slice(0, Math.max(topN, 1));
    return { best: candidates[0] || null, candidates };
  }
}

module.exports = { KB, normalize, tokenize };
