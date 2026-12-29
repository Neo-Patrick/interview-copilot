// 逐句声纹聚类（方案 A）：SpeakerEmbeddingExtractor 提 embedding → 余弦相似度对质心聚类 → 匿名标签 A/B/C…
const fs = require('fs');
const sherpa = require('sherpa-onnx-node');

class SpeakerTracker {
  constructor(cfg, modelPath) {
    this.cfg = cfg || {};
    this.modelPath = modelPath || '';
    this.extractor = null;
    this.tried = false;
    this.dim = 0;
    this.speakers = []; // { label, vec: Float32Array, count }
    this.threshold = this.cfg.speaker?.threshold ?? 0.55;
    this.minSamples = Math.round((this.cfg.speaker?.minSeconds ?? 0.8) * 16000);
    this.maxSpeakers = this.cfg.speaker?.maxSpeakers ?? 6;
    this.initMs = 0;
    this.err = null;
  }

  available() {
    return !!this._ensure();
  }

  reset() {
    this.speakers = [];
  }

  _ensure() {
    if (this.tried) return this.extractor;
    this.tried = true;
    if (this.cfg.speaker && this.cfg.speaker.enabled === false) return null;
    try {
      if (!this.modelPath || !fs.existsSync(this.modelPath)) return null;
      const t0 = Date.now();
      this.extractor = new sherpa.SpeakerEmbeddingExtractor({
        model: this.modelPath,
        numThreads: this.cfg.asr?.numThreads ?? 4,
        provider: 'cpu',
        debug: 0,
      });
      this.dim = this.extractor.dim || 0;
      this.initMs = Date.now() - t0;
    } catch (e) {
      this.extractor = null;
      this.err = String((e && e.message) || e);
    }
    return this.extractor;
  }

  _embedding(samples) {
    const stream = this.extractor.createStream();
    stream.acceptWaveform({ samples, sampleRate: 16000 });
    // Electron 主进程禁止 external buffer，必须传 false
    return this.extractor.compute(stream, false);
  }

  static _cos(a, b) {
    let dot = 0, na = 0, nb = 0;
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
    if (na === 0 || nb === 0) return 0;
    return dot / Math.sqrt(na * nb);
  }

  static _label(i) {
    const base = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    return i < base.length ? base[i] : 'S' + (i + 1);
  }

  static _rms(samples) {
    let s = 0;
    for (let i = 0; i < samples.length; i++) s += samples[i] * samples[i];
    return Math.sqrt(s / Math.max(1, samples.length));
  }

  // samples: Float32Array @16k mono（单句音频）；返回 { label, sim, isNew } 或 null（不可用/太短/太安静）
  assign(samples) {
    if (!this._ensure()) return null;
    if (!samples || samples.length < this.minSamples) return null;
    if (SpeakerTracker._rms(samples) < 0.004) return null; // 几乎静音的片段不参与聚类，避免噪声造出假说话人
    try {
      const vec = this._embedding(samples);
      if (!vec || !vec.length) return null;
      let best = -1;
      let bestSim = -2;
      for (let i = 0; i < this.speakers.length; i++) {
        const sim = SpeakerTracker._cos(vec, this.speakers[i].vec);
        if (sim > bestSim) { bestSim = sim; best = i; }
      }
      const _update = (sp) => {
        const c = sp.count;
        for (let k = 0; k < sp.vec.length; k++) sp.vec[k] = (sp.vec[k] * c + vec[k]) / (c + 1);
        sp.count = c + 1;
      };
      if (best >= 0 && bestSim >= this.threshold) {
        const sp = this.speakers[best];
        _update(sp);
        return { label: sp.label, sim: bestSim, isNew: false };
      }
      if (this.speakers.length < this.maxSpeakers) {
        const sp = { label: SpeakerTracker._label(this.speakers.length), vec: Float32Array.from(vec), count: 1 };
        this.speakers.push(sp);
        return { label: sp.label, sim: best >= 0 ? bestSim : null, isNew: true };
      }
      if (best >= 0) {
        const sp = this.speakers[best];
        _update(sp);
        return { label: sp.label, sim: bestSim, isNew: false };
      }
      return null;
    } catch (e) {
      this.err = String((e && e.message) || e);
      return null;
    }
  }
}

module.exports = { SpeakerTracker };
