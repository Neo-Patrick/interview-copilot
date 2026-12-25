// 清理题库答案：① 内部备注段落 ② 「问：/变体：/答：」题干脚手架
// 用法: node scripts/clean-kb-notes.js
const fs = require('fs');
const path = require('path');

const KB_FILE = path.join(__dirname, '..', 'data', 'kb.json');
const NOTE_LINE = /^\s*((数字)?口径(与)?(来源|边界)（内部|口径来源（内部)/;

function stripInternalNotes(text) {
  return String(text || '')
    .split('\n')
    .filter((l) => !NOTE_LINE.test(l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\s+$/, '');
}

function stripScaffold(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const t = line.trim();
    if (/^问[：:]/.test(t)) continue;                    // 题干回显（界面已有 question 字段）
    if (/^[-*]\s*变体/.test(t)) continue;                 // 变体行（已存 variants 字段）
    const m = t.match(/^答(?:（[^）]*）\s*[：:]\s*(.*)|[：:]\s*(.*)|（[^）]*）\s*)$/);
    if (m) {
      const rest = ((m[1] !== undefined ? m[1] : m[2]) || '').trim();
      if (rest) out.push(rest);                           // 带指引的答行：保留内容、去掉「答（…）：」前缀
      continue;                                           // 纯标签行「答（可照背，约 xx 秒）」直接丢弃
    }
    out.push(line);
  }
  return out.join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function cleanAnswer(text) {
  return stripScaffold(stripInternalNotes(text));
}

if (require.main === module) {
  if (!fs.existsSync(KB_FILE)) {
    console.error('未找到 data/kb.json，请先运行: npm run init-data');
    process.exit(1);
  }
  const kb = JSON.parse(fs.readFileSync(KB_FILE, 'utf8'));
  let changed = 0;
  let charsRemoved = 0;
  for (const it of kb.items || []) {
    const before = it.answer || '';
    const after = cleanAnswer(before);
    if (after !== before) {
      changed++;
      charsRemoved += before.length - after.length;
      it.answer = after;
    }
  }
  fs.writeFileSync(KB_FILE, JSON.stringify(kb, null, 2), 'utf8');
  console.log(`清理完成：${changed} 条答案有改动，共删除 ${charsRemoved} 字符`);

  const left = (kb.items || []).flatMap((it) =>
    (it.answer || '').split('\n')
      .filter((l) => /不照背/.test(l) || /^问[：:]/.test(l.trim()) || /^[-*]\s*变体/.test(l.trim()) || /^答(?:（[^）]*）|[：:])/.test(l.trim()))
      .map((l) => it.id + ' | ' + l.slice(0, 60)));
  console.log('残留待清行（不照背/问/变体/答）:', left.length);
  left.slice(0, 10).forEach((l) => console.log('  !!', l));
}

module.exports = { stripInternalNotes, stripScaffold, cleanAnswer };
