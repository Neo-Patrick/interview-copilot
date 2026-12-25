const fs = require('fs');
const path = require('path');

function pad(n) { return String(n).padStart(2, '0'); }
function fmtTime(d) { return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; }
function stamp(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

class Session {
  constructor(sessionsRoot) {
    const now = new Date();
    this.dir = path.join(sessionsRoot, stamp(now));
    fs.mkdirSync(this.dir, { recursive: true });
    this.data = { startedAt: now.toISOString(), transcript: [], qa: [] };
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

  save() {
    try {
      fs.writeFileSync(path.join(this.dir, 'session.json'), JSON.stringify(this.data, null, 2), 'utf8');
      const lines = ['# 面试会话记录', '', `开始：${this.data.startedAt}`, '', '## 转写', ''];
      for (const u of this.data.transcript) {
        const who = u.role === 'candidate' ? '我' : (u.speaker ? '说话人' + u.speaker : '面试官');
        lines.push(`- [${fmtTime(new Date(u.at))}] ${who}：${u.text}`);
      }
      lines.push('', '## 问答', '');
      for (const qa of this.data.qa) {
        lines.push(`### [${fmtTime(new Date(qa.at))}] ${qa.question}`);
        if (qa.resolved && qa.resolved !== qa.question) lines.push(`- 补全理解：${qa.resolved}`);
        if (qa.anchor) lines.push(`- 话题锚点：${qa.anchor}`);
        const src = qa.source === 'kb'
          ? `题库命中（${qa.kbId}${qa.via === 'ai-analyze' ? '，AI预分析' : ''}${typeof qa.score === 'number' ? '，score=' + qa.score.toFixed(2) : ''}，${qa.ms}ms）`
          : qa.source === 'fusion'
            ? `AI 融合版·依据题库（${qa.kbId}，${qa.ms}ms）`
            : qa.source === 'knowledge'
              ? `知识题·AI 生成（依据 ${qa.kbId}，${qa.ms}ms）`
              : qa.source === 'llm' ? `AI 生成（${qa.ms}ms）` : '未命中 / 无答案';
        lines.push(`- 来源：${src}`);
        if (qa.answer) lines.push('', qa.answer, '');
      }
      fs.writeFileSync(path.join(this.dir, 'transcript.md'), lines.join('\n'), 'utf8');
    } catch (e) {
      console.error('[session] save error:', e.message);
    }
  }
}

module.exports = { Session };
