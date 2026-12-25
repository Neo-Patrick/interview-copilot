// ASR 识别结果去重后处理：折叠流式小模型常见的叠字/叠词伪影
// 例：「请请你」→「请你」、「介绍介绍」→「介绍」、「消费消费」→「消费」
const KEEP_REDUP = [
  '说说', '讲讲', '聊聊', '谈谈', '看看', '想想', '试试', '问问', '听听', '找找',
  '谢谢', '常常', '刚刚', '慢慢', '好好', '多多', '天天', '年年', '人人', '种种',
  '样样', '个个', '处处', '时时', '往往', '渐渐', '统统', '通通', '默默', '悄悄',
  '轻轻', '紧紧', '仅仅', '偏偏', '明明', '恰恰', '稍稍', '一一', '微微', '稍稍',
];

function dedupeAsrText(text) {
  if (!text) return text;
  let s = String(text);
  // 保护正常叠词（占位为私有区单字符，避免参与后续折叠）
  const map = new Map();
  s = s.replace(new RegExp(KEEP_REDUP.join('|'), 'g'), (m) => {
    if (!map.has(m)) map.set(m, map.size);
    return `\uE000${map.get(m)}\uE001`;
  });
  // 1) 连续重复的中文词块（2~6 字）：介绍介绍 / 项目项目
  s = s.replace(/([\u4e00-\u9fff]{2,6})\1+/g, '$1');
  // 2) 连续重复的英文/数字词：Spring Spring
  s = s.replace(/\b([A-Za-z0-9+#._-]+)(\s+\1\b)+/gi, '$1');
  // 3) 连续重复单字：请请你 / 成成就 / 复复
  s = s.replace(/([\u4e00-\u9fff])\1+/g, '$1');
  // 4) 重复的受保护叠词：说说说说 → 说说
  s = s.replace(/(\uE000\d+\uE001)\1+/g, '$1');
  // 还原
  s = s.replace(/\uE000(\d+)\uE001/g, (_m, i) => {
    for (const [w, idx] of map) if (String(idx) === i) return w;
    return '';
  });
  return s;
}

const fs = require('fs');
const path = require('path');

let FIXES = null;
function loadFixes() {
  if (FIXES) return FIXES;
  FIXES = [];
  try {
    const p = path.join(__dirname, '..', '..', 'data', 'asr-fixes.json');
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    for (const pair of (j.fixes || [])) {
      if (Array.isArray(pair) && pair[0] && pair[1]) FIXES.push(pair);
    }
  } catch { /* 词典缺失时不做替换 */ }
  return FIXES;
}

// 同音/近音纠错词典（data/asr-fixes.json）：仅作用于显示与后续问答文本
function applyAsrFixes(text) {
  if (!text) return text;
  let s = String(text);
  for (const [from, to] of loadFixes()) {
    if (/^[\x20-\x7e]+$/.test(from)) {
      const re = new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      s = s.replace(re, to);
    } else {
      s = s.split(from).join(to);
    }
  }
  return s;
}

module.exports = { dedupeAsrText, applyAsrFixes, KEEP_REDUP };
