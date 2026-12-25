// 把 data/kb-knowledge.json 的知识点条目并入 data/kb.json
// 幂等：已有 knowledge 条目先移除再追加（用于 knowledge 类重新提取后整体替换）
// 用法: node scripts/add-knowledge.js
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const KB_FILE = path.join(ROOT, 'data', 'kb.json');
const K_FILE = path.join(ROOT, 'data', 'kb-knowledge.json');

if (!fs.existsSync(K_FILE)) {
  console.error('未找到 data/kb-knowledge.json，请先按 README 的 knowledge 生成步骤生成该文件。');
  process.exit(1);
}
if (!fs.existsSync(KB_FILE)) {
  console.error('未找到 data/kb.json，请先运行: npm run init-data');
  process.exit(1);
}

const kb = JSON.parse(fs.readFileSync(KB_FILE, 'utf8'));
const k = JSON.parse(fs.readFileSync(K_FILE, 'utf8'));
const keep = (kb.items || []).filter((it) => it.type !== 'knowledge');
const add = (k.items || []).map((it) => ({
  id: it.id,
  type: 'knowledge',
  question: it.question,
  variants: it.variants || [],
  tags: it.tags || [],
  boundary: it.boundary || '',
  outline: it.outline || '',
  answer: '',
  sourceRef: it.sourceRef || [],
  source: it.source || 'extract:knowledge',
  enabled: it.enabled !== false,
}));
const ids = new Set(keep.map((x) => x.id));
for (const it of add) {
  if (ids.has(it.id)) { console.error('id 冲突:', it.id); process.exit(1); }
  ids.add(it.id);
}
const all = [...keep, ...add];
fs.writeFileSync(KB_FILE, JSON.stringify({ version: 2, updatedAt: new Date().toISOString(), items: all }, null, 2), 'utf8');
const by = {};
for (const it of all) by[it.type] = (by[it.type] || 0) + 1;
console.log('kb.json 合并完成：共', all.length, '条', JSON.stringify(by));
