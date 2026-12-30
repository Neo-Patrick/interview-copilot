const fs = require('fs');
const path = require('path');

const SCOPE_DIMS = [
  { key: 'company', scopeKey: 'companies', label: '公司' },
  { key: 'round', scopeKey: 'rounds', label: '轮次' },
  { key: 'direction', scopeKey: 'directions', label: '方向' },
];

const KB_TYPES = ['fixed', 'project', 'mix', 'knowledge'];
const TYPE_LABELS = { fixed: '固定口径', project: '项目事实', mix: '八股+项目', knowledge: '知识题' };

function clone(v) {
  return v == null ? v : JSON.parse(JSON.stringify(v));
}

function normVal(v) {
  return String(v == null ? '' : v).normalize('NFKC').trim();
}

function normKey(v) {
  return normVal(v).toLowerCase();
}

function uniqueNormalized(list) {
  const out = [];
  const seen = new Set();
  for (const x of list) {
    const s = normVal(x);
    if (!s) continue;
    const k = s.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  return out;
}

function normalizeList(v) {
  if (Array.isArray(v)) return uniqueNormalized(v);
  if (typeof v === 'string') return uniqueNormalized(v.split(/[,，、;；\n]/));
  return [];
}

function normalizeVariants(v) {
  if (Array.isArray(v)) return uniqueNormalized(v);
  if (typeof v === 'string') return uniqueNormalized(v.split('|'));
  return [];
}

function normalizeScope(scope) {
  const out = {};
  if (!scope || typeof scope !== 'object' || Array.isArray(scope)) return out;
  for (const d of SCOPE_DIMS) {
    let list = normalizeList(scope[d.scopeKey]);
    if (list.some((x) => x === '*')) list = [];
    if (list.length) out[d.scopeKey] = list;
  }
  return out;
}

function profileTypes(profile) {
  const raw = profile && Array.isArray(profile.types) ? profile.types : [];
  const valid = KB_TYPES.filter((t) => raw.includes(t));
  if (!valid.length || valid.length === KB_TYPES.length) return [];
  return valid;
}

function itemScopeAllows(item, profile) {
  if (!profile) return true;
  const scope = normalizeScope(item && item.scope);
  for (const d of SCOPE_DIMS) {
    const pv = normKey(profile[d.key]);
    if (!pv) continue;
    const vals = (scope[d.scopeKey] || []).map(normKey);
    if (!vals.length) continue;
    if (!vals.includes(pv)) return false;
  }
  return true;
}

function itemTypeAllows(item, profile) {
  const types = profileTypes(profile);
  return !types.length || types.includes((item && item.type) || 'fixed');
}

function normalizeExtraItem(raw, profileId, idx) {
  const it = raw && typeof raw === 'object' ? raw : {};
  const type = KB_TYPES.includes(it.type) ? it.type : 'fixed';
  const question = normVal(it.question);
  if (!question) throw new Error('场景专属题缺少题目');
  const rec = {
    id: normVal(it.id) || `extra-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    type,
    question: question.slice(0, 300),
    variants: normalizeVariants(it.variants),
    tags: normalizeList(it.tags),
    answer: typeof it.answer === 'string' ? it.answer : '',
    source: normVal(it.source) || `scene:${profileId}`,
    enabled: it.enabled !== false,
  };
  if (type === 'knowledge') {
    rec.boundary = typeof it.boundary === 'string' ? it.boundary : '';
    rec.outline = typeof it.outline === 'string' ? it.outline : '';
    rec.answer = '';
  } else {
    if (!rec.answer.trim()) throw new Error(`场景专属题「${question.slice(0, 20)}」缺少答案`);
    if (typeof it.boundary === 'string' && it.boundary) rec.boundary = it.boundary;
    if (typeof it.outline === 'string' && it.outline) rec.outline = it.outline;
  }
  if (Array.isArray(it.numbersUsed) && it.numbersUsed.length) {
    rec.numbersUsed = normalizeList(it.numbersUsed);
  }
  if (Array.isArray(it.factsRef) && it.factsRef.length) {
    rec.factsRef = normalizeList(it.factsRef);
  }
  return rec;
}

function normalizeProfile(input, opts) {
  opts = opts || {};
  const src = input && typeof input === 'object' ? input : {};
  const id = normVal(opts.id || src.id) || `scene-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const name = normVal(src.name);
  if (!name) throw new Error('场景名称不能为空');
  const profile = {
    id,
    name: name.slice(0, 80),
    company: normVal(src.company).slice(0, 60),
    round: normVal(src.round).slice(0, 60),
    direction: normVal(src.direction).slice(0, 60),
    types: profileTypes({ types: src.types }),
    disableIds: normalizeList(src.disableIds),
    extraItems: [],
  };
  const extras = Array.isArray(src.extraItems) ? src.extraItems : [];
  const seenExtra = new Set();
  profile.extraItems = extras.map((raw, i) => {
    const e = normalizeExtraItem(raw, id, i);
    if (seenExtra.has(e.id)) throw new Error(`场景专属题 id 重复：${e.id}`);
    seenExtra.add(e.id);
    return e;
  });
  return profile;
}

function extraItemsForProfile(profile) {
  const arr = profile && Array.isArray(profile.extraItems) ? profile.extraItems : [];
  return arr
    .filter((it) => it && it.enabled !== false && normVal(it.question))
    .map((it) => ({
      ...clone(it),
      type: KB_TYPES.includes(it.type) ? it.type : 'fixed',
      variants: Array.isArray(it.variants) ? it.variants.slice() : [],
      tags: Array.isArray(it.tags) ? it.tags.slice() : [],
      answer: typeof it.answer === 'string' ? it.answer : '',
      enabled: it.enabled !== false,
    }));
}

function effectiveItems(items, profile) {
  const base = (Array.isArray(items) ? items : []).filter((it) => it && it.enabled !== false);
  if (!profile) return base.map((it) => clone(it));
  const extras = extraItemsForProfile(profile);
  const extraMap = new Map(extras.map((it) => [it.id, it]));
  const disable = new Set(Array.isArray(profile.disableIds) ? profile.disableIds : []);
  const out = [];
  const used = new Set();
  for (const it of base) {
    if (!itemScopeAllows(it, profile)) continue;
    if (!itemTypeAllows(it, profile)) continue;
    if (extraMap.has(it.id)) {
      out.push({ ...extraMap.get(it.id) });
      used.add(it.id);
      continue;
    }
    if (disable.has(it.id)) continue;
    out.push({ ...clone(it) });
  }
  for (const ex of extras) {
    if (used.has(ex.id)) continue;
    if (disable.has(ex.id)) continue;
    out.push({ ...ex });
  }
  return out;
}

function sceneCounts(items, profile) {
  const total = (Array.isArray(items) ? items : []).filter((it) => it && it.enabled !== false).length;
  return { available: effectiveItems(items, profile).length, total };
}

function snapshotScene(profile) {
  if (!profile) return null;
  return {
    id: profile.id,
    name: profile.name,
    company: profile.company || '',
    round: profile.round || '',
    direction: profile.direction || '',
    types: Array.isArray(profile.types) ? profile.types.slice() : [],
  };
}

class SceneStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.data = { version: 1, activeProfileId: null, profiles: [] };
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        const profiles = [];
        const seen = new Set();
        for (const p of (Array.isArray(raw.profiles) ? raw.profiles : [])) {
          try {
            const np = normalizeProfile(p, { id: p && p.id });
            if (seen.has(np.id)) continue;
            seen.add(np.id);
            profiles.push(np);
          } catch (e) {
            console.error('[scenes] skip invalid profile:', e && e.message || e);
          }
        }
        let active = typeof raw.activeProfileId === 'string' ? raw.activeProfileId : null;
        if (!profiles.some((p) => p.id === active)) active = null;
        this.data = { version: 1, activeProfileId: active, profiles };
      } else {
        this.data = { version: 1, activeProfileId: null, profiles: [] };
      }
    } catch (e) {
      console.error('[scenes] load error:', e && e.message || e);
      this.data = { version: 1, activeProfileId: null, profiles: [] };
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const out = {
      version: 1,
      updatedAt: new Date().toISOString(),
      activeProfileId: this.data.activeProfileId,
      profiles: this.data.profiles,
    };
    fs.writeFileSync(this.filePath, JSON.stringify(out, null, 2) + '\n', 'utf8');
  }

  list() {
    return clone(this.data.profiles) || [];
  }

  getProfile(id) {
    const p = this.data.profiles.find((x) => x.id === id);
    return p ? clone(p) : null;
  }

  getActiveProfile() {
    const id = this.data.activeProfileId;
    if (!id) return null;
    return this.getProfile(id);
  }

  setActive(id) {
    if (id == null || id === '' || id === '__all__') {
      this.data.activeProfileId = null;
      this.save();
      return null;
    }
    if (!this.data.profiles.some((p) => p.id === id)) throw new Error('场景不存在');
    this.data.activeProfileId = id;
    this.save();
    return this.getProfile(id);
  }

  upsertProfile(input) {
    const src = input && typeof input === 'object' ? input : {};
    const idx = src.id ? this.data.profiles.findIndex((p) => p.id === src.id) : -1;
    let profile;
    if (idx >= 0) {
      const existing = this.data.profiles[idx];
      const merged = { ...existing, ...src };
      if (src.extraItems === undefined) merged.extraItems = existing.extraItems;
      profile = normalizeProfile(merged, { id: existing.id });
      this.data.profiles[idx] = profile;
    } else {
      profile = normalizeProfile(src, { id: src.id || undefined });
      if (this.data.profiles.some((p) => p.id === profile.id)) throw new Error('场景 id 已存在');
      this.data.profiles.push(profile);
    }
    this.save();
    return clone(profile);
  }

  deleteProfile(id) {
    const n = this.data.profiles.length;
    this.data.profiles = this.data.profiles.filter((p) => p.id !== id);
    if (this.data.profiles.length === n) return false;
    if (this.data.activeProfileId === id) this.data.activeProfileId = null;
    this.save();
    return true;
  }

  updateExtraItem(profileId, itemId, patch) {
    const profile = this.data.profiles.find((p) => p.id === profileId);
    if (!profile) return null;
    const extra = (profile.extraItems || []).find((x) => x.id === itemId);
    if (!extra) return null;
    Object.assign(extra, patch || {});
    this.save();
    return clone(extra);
  }
}

module.exports = {
  SCOPE_DIMS,
  KB_TYPES,
  TYPE_LABELS,
  normalizeList,
  normalizeVariants,
  normalizeScope,
  profileTypes,
  itemScopeAllows,
  itemTypeAllows,
  normalizeProfile,
  extraItemsForProfile,
  effectiveItems,
  sceneCounts,
  snapshotScene,
  SceneStore,
};
