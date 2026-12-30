const fs = require('fs');
const path = require('path');

function pad(n) { return String(n).padStart(2, '0'); }
function fmtTime(d) { return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; }
function stamp(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function parseTime(v) {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

function whoLabel(u) {
  if (u.role === 'candidate') return '我';
  return u.speaker ? `说话人${u.speaker}` : '面试官';
}

function qaSourceLabel(qa) {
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

function sceneLabel(scene) {
  if (!scene || typeof scene !== 'object') return '';
  const dims = [scene.company, scene.round, scene.direction].filter(Boolean).join(' / ');
  if (dims) return `${scene.name || ''}（${dims}）`;
  return scene.name || '';
}

function sessionToMarkdown(id, data) {
  const d = data || {};
  const lines = ['# 面试会话记录', ''];
  if (id) lines.push(`场次：${id}`);
  const sceneText = sceneLabel(d.scene);
  if (sceneText) lines.push(`场景：${sceneText}`);
  lines.push(`开始：${d.startedAt || ''}`);
  if (d.endedAt) lines.push(`结束：${d.endedAt}`);
  lines.push('', '## 转写', '');
  for (const u of (Array.isArray(d.transcript) ? d.transcript : [])) {
    const when = parseTime(u.at);
    const ts = when != null ? fmtTime(new Date(when)) : '';
    lines.push(`- [${ts}] ${whoLabel(u)}：${u.text || ''}`);
  }
  lines.push('', '## 问答', '');
  for (const qa of (Array.isArray(d.qa) ? d.qa : [])) {
    const when = parseTime(qa.at);
    const ts = when != null ? fmtTime(new Date(when)) : '';
    lines.push(`### [${ts}] ${qa.question || ''}`);
    if (qa.resolved && qa.resolved !== qa.question) lines.push(`- 补全理解：${qa.resolved}`);
    if (qa.anchor) lines.push(`- 话题锚点：${qa.anchor}`);
    lines.push(`- 来源：${qaSourceLabel(qa)}`);
    if (qa.error) lines.push(`- 错误：${qa.error}`);
    if (qa.answer) lines.push('', qa.answer, '');
  }
  lines.push('');
  return lines.join('\n');
}

class Session {
  constructor(sessionsRoot, opts) {
    const now = new Date();
    const base = stamp(now);
    let dir = path.join(sessionsRoot, base);
    let n = 2;
    while (fs.existsSync(dir)) dir = path.join(sessionsRoot, `${base}_${n++}`);
    this.dir = dir;
    fs.mkdirSync(this.dir, { recursive: true });
    this.data = { startedAt: now.toISOString(), transcript: [], qa: [] };
    if (opts && opts.scene && typeof opts.scene === 'object') {
      this.data.scene = {
        id: opts.scene.id || '',
        name: opts.scene.name || '',
        company: opts.scene.company || '',
        round: opts.scene.round || '',
        direction: opts.scene.direction || '',
        types: Array.isArray(opts.scene.types) ? opts.scene.types.slice() : [],
      };
    }
    this.save();
  }

  addUtterance(text, speaker, role) {
    this.data.transcript.push({ at: new Date().toISOString(), role: role || 'interviewer', speaker: speaker || null, text });
    this.save();
  }

  addQA(entry) {
    this.data.qa.push({ at: new Date().toISOString(), ...entry });
    this.save();
  }

  finish() {
    if (!this.data.endedAt) {
      this.data.endedAt = new Date().toISOString();
      this.save();
    }
  }

  save() {
    try {
      fs.writeFileSync(path.join(this.dir, 'session.json'), JSON.stringify(this.data, null, 2), 'utf8');
      fs.writeFileSync(path.join(this.dir, 'transcript.md'), sessionToMarkdown(path.basename(this.dir), this.data), 'utf8');
    } catch (e) {
      console.error('[session] save error:', e.message);
    }
  }
}

function listHistorySessions(sessionsRoot, opts) {
  const o = opts || {};
  const root = path.resolve(sessionsRoot);
  const active = o.activeDir ? path.resolve(o.activeDir) : null;
  const includeEmpty = !!o.includeEmpty;
  let names = [];
  try { names = fs.readdirSync(root); } catch { return []; }
  const items = [];
  for (const name of names) {
    const dir = path.join(root, name);
    let st;
    try { st = fs.statSync(dir); } catch { continue; }
    if (!st.isDirectory()) continue;
    const jsonPath = path.join(dir, 'session.json');
    let data;
    let mtimeMs = st.mtimeMs;
    try {
      const jst = fs.statSync(jsonPath);
      mtimeMs = jst.mtimeMs;
      data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    } catch { continue; }
    if (!data || typeof data !== 'object') continue;
    if (active && path.resolve(dir) === active) continue;
    const transcript = Array.isArray(data.transcript) ? data.transcript : [];
    const qa = Array.isArray(data.qa) ? data.qa : [];
    if (!includeEmpty && transcript.length === 0 && qa.length === 0) continue;
    const startedMs = parseTime(data.startedAt) ?? mtimeMs;
    const endedMs = parseTime(data.endedAt);
    const previewSource = qa.length
      ? ((qa.find((x) => x && x.question) || {}).question || '')
      : ((transcript.find((x) => x && x.text) || {}).text || '');
    const preview = String(previewSource).replace(/\s+/g, ' ').trim().slice(0, 80);
    items.push({
      id: name,
      startedAt: new Date(startedMs).toISOString(),
      endedAt: endedMs != null ? new Date(endedMs).toISOString() : null,
      transcriptCount: transcript.length,
      qaCount: qa.length,
      scene: data.scene && typeof data.scene === 'object' ? {
        name: data.scene.name || '',
        company: data.scene.company || '',
        round: data.scene.round || '',
        direction: data.scene.direction || '',
      } : null,
      preview,
    });
  }
  items.sort((a, b) => {
    const diff = Date.parse(b.startedAt) - Date.parse(a.startedAt);
    if (diff) return diff;
    return a.id < b.id ? 1 : (a.id > b.id ? -1 : 0);
  });
  return items;
}

function readHistorySession(sessionsRoot, id) {
  const root = path.resolve(sessionsRoot);
  const sid = String(id || '');
  if (!sid || sid === '.' || sid === '..' || path.basename(sid) !== sid || /[\\/]/.test(sid)) {
    throw new Error('非法记录 ID');
  }
  const dir = path.join(root, sid);
  const dirAbs = path.resolve(dir);
  if (path.dirname(dirAbs) !== root) throw new Error('非法记录路径');
  let st;
  try { st = fs.statSync(dirAbs); } catch { throw new Error('记录不存在'); }
  if (!st.isDirectory()) throw new Error('记录不存在');
  const jsonPath = path.join(dirAbs, 'session.json');
  let data;
  try { data = JSON.parse(fs.readFileSync(jsonPath, 'utf8')); } catch { throw new Error('记录数据损坏或缺失'); }
  if (!data || typeof data !== 'object') throw new Error('记录数据无效');
  return { id: sid, dir: dirAbs, data };
}

module.exports = { Session, sceneLabel, sessionToMarkdown, listHistorySessions, readHistorySession };
