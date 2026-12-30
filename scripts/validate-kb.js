// 题库校验：schema / type 规则 / 元信息泄漏 / numbersUsed 自检与可追溯性 / 与 fixed 查重
// 用法: node scripts/validate-kb.js
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const KB_FILE = path.join(ROOT, 'data', 'kb.json');
if (!fs.existsSync(KB_FILE)) {
  console.error('未找到 data/kb.json，请先运行: npm run init-data');
  process.exit(1);
}
const kb = JSON.parse(fs.readFileSync(KB_FILE, 'utf8'));
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch { return ''; } };
const corpus = [read('data/facts.md'), read('data/profile/projects.md'), read('data/profile/self-intro.md'), read('data/profile/resume.md')].join('\n');
const corpusFlat = corpus.replace(/[\s，,、；;（）()"“”]/g, '');

const TYPES = ['fixed', 'project', 'mix', 'knowledge'];
const errors = [];
const warns = [];
const softNotes = [];
const untraced = [];

const items = kb.items || [];
const seen = new Set();
const fixedQ = [];

function bigrams(s) {
  const t = String(s || '').replace(/[\s，。？！?!、,.：:；;“”"'（）()]/g, '');
  const out = new Set();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
}

for (const it of items) {
  const tag = `${it.id || '?'}`;
  if (!it.id) errors.push(`${tag}: 缺少 id`);
  if (seen.has(it.id)) errors.push(`${tag}: id 重复`);
  seen.add(it.id);
  if (!TYPES.includes(it.type)) errors.push(`${tag}: type 非法 (${it.type})`);
  if (!it.question || !it.question.trim()) errors.push(`${tag}: question 为空`);
  if (!Array.isArray(it.variants) || !it.variants.length) warns.push(`${tag}: 无 variants`);
  if (it.scope !== undefined) {
    if (!it.scope || typeof it.scope !== 'object' || Array.isArray(it.scope)) {
      errors.push(`${tag}: scope 必须是对象`);
    } else {
      for (const k of ['companies', 'rounds', 'directions']) {
        if (it.scope[k] === undefined) continue;
        if (!Array.isArray(it.scope[k])) { errors.push(`${tag}: scope.${k} 必须是数组`); continue; }
        for (const v of it.scope[k]) {
          if (typeof v !== 'string' || !v.trim()) errors.push(`${tag}: scope.${k} 含空/非字符串值`);
        }
      }
    }
  }
  if (it.type === 'knowledge') {
    if (it.answer && it.answer.trim()) warns.push(`${tag}: knowledge 类不应存长答案`);
    if (!it.boundary) errors.push(`${tag}: knowledge 缺 boundary`);
    if (!it.outline) warns.push(`${tag}: knowledge 缺 outline`);
  } else {
    if (!it.answer || !it.answer.trim()) errors.push(`${tag}: ${it.type} 缺 answer`);
  }
  // 元信息泄漏：内部备注 / 代码核实痕迹不应出现在可直接展示的答案里
  const leak = String(it.answer || '').match(/(不照背|代码核实|据代码|（内部[，,]|\(内部[，,]|口径来源（内部)/);
  if (leak) errors.push(`${tag}: answer 疑似含内部元信息「${leak[0]}」`);
  // numbersUsed：必须出现在 answer 中；尽量能在 facts/profile 里找到
  if (Array.isArray(it.numbersUsed) && it.numbersUsed.length) {
    const ansFlat = String(it.answer || '').replace(/[\s，,]/g, '');
    for (const nu of it.numbersUsed) {
      const nuFlat = String(nu).replace(/[\s，,]/g, '');
      if (!ansFlat.includes(nuFlat)) {
        const digits = String(nu).match(/\d+/g) || [];
        const digitsOk = digits.length > 0 && digits.every((d) => ansFlat.includes(d));
        if (digitsOk) {
          // 数字已出现，仅标签措辞不同（例如 "acks 1" 写成 "acks 配 1"）——通过
        } else if (digits.length > 0) {
          errors.push(`${tag}: numbersUsed「${nu}」的数字未出现在 answer 中`);
        } else {
          softNotes.push(`${tag}: numbersUsed「${nu}」为中文数词/描述，请人工确认与答案一致`);
        }
      }
      if (!corpusFlat.includes(nuFlat)) untraced.push(`${tag} | ${nu}`);
    }
  }
  if (it.type === 'fixed') fixedQ.push(it);
}

// 与 fixed 查重（题干 bigram Jaccard > 0.55）
for (const it of items) {
  if (it.type === 'fixed') continue;
  const a = bigrams(it.question);
  for (const f of fixedQ) {
    const b = bigrams(f.question);
    let inter = 0;
    for (const x of a) if (b.has(x)) inter++;
    const jac = inter / Math.max(1, a.size + b.size - inter);
    if (jac > 0.55) warns.push(`${it.id} 与 fixed ${f.id} 题干相似度 ${jac.toFixed(2)}`);
  }
}

// 场景预设校验（文件可选）
const SCENES_FILE = path.join(ROOT, 'data', 'scene-profiles.json');
if (fs.existsSync(SCENES_FILE)) {
  try {
    const sj = JSON.parse(fs.readFileSync(SCENES_FILE, 'utf8'));
    const profiles = Array.isArray(sj.profiles) ? sj.profiles : [];
    if (!Array.isArray(sj.profiles)) errors.push('scene-profiles: profiles 必须是数组');
    const pids = new Set();
    for (const p of profiles) {
      const tag = 'scene ' + ((p && p.id) || '?');
      if (!p || typeof p !== 'object') { errors.push('scene-profiles: 场景项必须是对象'); continue; }
      if (!p.id) errors.push(tag + ': 缺少 id');
      if (pids.has(p.id)) errors.push(tag + ': id 重复');
      pids.add(p.id);
      if (!p.name || !String(p.name).trim()) errors.push(tag + ': name 为空');
      if (p.types !== undefined && !Array.isArray(p.types)) errors.push(tag + ': types 必须是数组');
      if (p.disableIds !== undefined && !Array.isArray(p.disableIds)) errors.push(tag + ': disableIds 必须是数组');
      if (p.extraItems !== undefined && !Array.isArray(p.extraItems)) errors.push(tag + ': extraItems 必须是数组');
      const eids = new Set();
      for (const ex of (Array.isArray(p.extraItems) ? p.extraItems : [])) {
        const etag = tag + ' / ' + ((ex && ex.id) || '?');
        if (!ex || typeof ex !== 'object') { errors.push(etag + ': 专属题必须是对象'); continue; }
        if (!ex.id) errors.push(etag + ': 缺少 id');
        if (eids.has(ex.id)) errors.push(etag + ': 专属题 id 重复');
        eids.add(ex.id);
        if (!ex.question || !String(ex.question).trim()) errors.push(etag + ': question 为空');
        if (!['fixed', 'project', 'mix', 'knowledge'].includes(ex.type)) errors.push(etag + ': type 非法');
        if (ex.type !== 'knowledge' && (!ex.answer || !String(ex.answer).trim())) errors.push(etag + ': 缺 answer');
      }
    }
  } catch (e) {
    errors.push('scene-profiles 解析失败: ' + (e && e.message || e));
  }
}

console.log(`kb items=${items.length} | errors=${errors.length} warns=${warns.length} softNotes=${softNotes.length} | numbersUsed 未在文档类事实源命中的条目=${untraced.length}`);
if (errors.length) { console.log('--- ERRORS ---'); errors.forEach((e) => console.log('  ✗', e)); }
if (warns.length) { console.log('--- WARNS ---'); warns.slice(0, 20).forEach((w) => console.log('  !', w)); }
if (softNotes.length) { console.log('--- softNotes（中文数词表述差异，人工确认）---'); softNotes.slice(0, 20).forEach((w) => console.log('  ~', w)); }
if (untraced.length) { console.log('--- numbersUsed 未在 facts/profile 中找到（若源自代码或外部资料，请人工确认）---'); untraced.slice(0, 40).forEach((u) => console.log('  ·', u)); }
process.exit(errors.length ? 1 : 0);
