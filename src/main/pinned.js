const fs = require('fs');
const path = require('path');

class PinnedStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.ids = [];
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        const list = Array.isArray(raw && raw.ids) ? raw.ids : [];
        const out = [];
        for (const id of list) {
          if (typeof id !== 'string') continue;
          const s = id.trim();
          if (!s || out.includes(s)) continue;
          out.push(s);
        }
        this.ids = out;
      } else {
        this.ids = [];
      }
    } catch (e) {
      console.error('[pinned] load error:', e && e.message || e);
      this.ids = [];
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify({
      version: 1,
      updatedAt: new Date().toISOString(),
      ids: this.ids,
    }, null, 2) + '\n', 'utf8');
  }

  list() {
    return this.ids.slice();
  }

  has(id) {
    return this.ids.includes(id);
  }

  add(id) {
    const s = String(id || '').trim();
    if (!s) throw new Error('题目 ID 不能为空');
    if (this.ids.includes(s)) return { added: false, ids: this.list() };
    this.ids.push(s);
    this.save();
    return { added: true, ids: this.list() };
  }

  remove(id) {
    const s = String(id || '').trim();
    const n = this.ids.length;
    this.ids = this.ids.filter((x) => x !== s);
    if (this.ids.length !== n) {
      this.save();
      return true;
    }
    return false;
  }
}

module.exports = { PinnedStore };
