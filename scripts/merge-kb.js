// 将生成好的题库 JSON 合并进 data/kb.json（按 id 更新/追加，自动合并已有 variants，保留启用状态）
// 用法: node scripts/merge-kb.js <items.json> [more.json ...]
// 输入文件可以是 { "items": [...] } 或直接是条目数组。
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const KB_FILE = path.join(ROOT, 'data', 'kb.json');
const TYPES = ['fixed', 'project', 'mix', 'knowledge'];
const files = process.argv.slice(2).filter((a) => !a.startsWith('--'));

if (!files.length) {
  console.error('用法: node scripts/merge-kb.js <items.json> [more.json ...]');
  process.exit(1);
}

let kb = { version: 2, updatedAt: new Date().toISOString(), items: [] };
if (fs.existsSync(KB_FILE)) {
  try {
    const j = JSON.parse(fs.readFileSync(KB_FILE, 'utf8'));
    if (Array.isArray(j.items)) kb = j;
  } catch (e) {
    console.error('读取 data/kb.json 失败:', e.message);
    process.exit(1);
  }
}

const items = kb.items || [];
const byId = new Map(items.map((it) => [it.id, it]));
let added = 0;
let updated = 0;

for (const file of files) {
  const abs = path.resolve(process.cwd(), file);
  if (!fs.existsSync(abs)) {
    console.error('文件不存在:', file);
    process.exit(1);
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    console.error(`JSON 解析失败 ${file}:`, e.message);
    process.exit(1);
  }
  const incoming = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.items) ? parsed.items : null);
  if (!incoming) {
    console.error('输入文件需要是数组或 { "items": [...] }:', file);
    process.exit(1);
  }

  for (const raw of incoming) {
    if (!raw || typeof raw !== 'object') continue;
    if (!raw.id || typeof raw.id !== 'string') { console.error('条目缺少 id，跳过:', JSON.stringify(raw).slice(0, 80)); process.exit(1); }
    if (!raw.question || !String(raw.question).trim()) { console.error(`${raw.id}: question 为空`); process.exit(1); }
    if (!TYPES.includes(raw.type)) { console.error(`${raw.id}: type 非法 (${raw.type})`); process.exit(1); }

    const rec = {
      id: raw.id,
      type: raw.type,
      question: String(raw.question).trim(),
      variants: Array.isArray(raw.variants) ? raw.variants.filter(Boolean) : [],
      tags: Array.isArray(raw.tags) ? raw.tags.filter(Boolean) : [],
      answer: raw.type === 'knowledge' ? '' : String(raw.answer || ''),
      source: raw.source || 'generated',
      enabled: raw.enabled !== false,
    };
    if (Array.isArray(raw.numbersUsed)) rec.numbersUsed = raw.numbersUsed;
    if (Array.isArray(raw.factsRef)) rec.factsRef = raw.factsRef;
    if (raw.boundary !== undefined) rec.boundary = raw.boundary;
    if (raw.outline !== undefined) rec.outline = raw.outline;
    if (Array.isArray(raw.sourceRef)) rec.sourceRef = raw.sourceRef;

    const old = byId.get(rec.id);
    if (old) {
      const merged = {
        ...old,
        ...rec,
        type: rec.type || old.type,
        // 保留应用内学习到的新变体，避免重新合并时丢失
        variants: [...new Set([...(old.variants || []), ...(rec.variants || [])])],
        enabled: old.enabled !== false,
        updatedAt: raw.updatedAt || old.updatedAt || new Date().toISOString(),
      };
      if (!rec.answer && old.answer && rec.type !== 'knowledge') merged.answer = old.answer;
      const idx = items.indexOf(old);
      items[idx] = merged;
      byId.set(merged.id, merged);
      updated++;
    } else {
      rec.updatedAt = raw.updatedAt || new Date().toISOString();
      items.push(rec);
      byId.set(rec.id, rec);
      added++;
    }
  }
}

fs.writeFileSync(KB_FILE, JSON.stringify({ version: 2, updatedAt: new Date().toISOString(), items }, null, 2), 'utf8');
const byType = {};
for (const it of items) byType[it.type] = (byType[it.type] || 0) + 1;
console.log(`合并完成：新增 ${added} 条，更新 ${updated} 条，共 ${items.length} 条`, JSON.stringify(byType));
console.log('下一步建议运行: node scripts/validate-kb.js');
