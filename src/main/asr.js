const path = require('path');
const fs = require('fs');
const sherpa = require('sherpa-onnx-node');

// Electron 主进程禁止 external buffer，sherpa.readWave 会报错，这里自行解析 WAV
function readWavFile(wavPath) {
  const b = fs.readFileSync(wavPath);
  let off = 12;
  let fmt = null;
  let dataOff = -1;
  let dataLen = 0;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4);
    const size = b.readUInt32LE(off + 4);
    if (id === 'fmt ') {
      fmt = {
        format: b.readUInt16LE(off + 8),
        channels: b.readUInt16LE(off + 10),
        rate: b.readUInt32LE(off + 12),
        bits: b.readUInt16LE(off + 22),
      };
    } else if (id === 'data') {
      dataOff = off + 8;
      dataLen = Math.min(size, b.length - dataOff);
      break;
    }
    off += 8 + size + (size % 2);
  }
  if (!fmt || dataOff < 0 || fmt.bits !== 16) throw new Error('unsupported wav: ' + wavPath);
  const frame = fmt.channels * 2;
  const n = Math.floor(dataLen / frame);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = b.readInt16LE(dataOff + i * frame) / 32768;
  return { samples: out, sampleRate: fmt.rate };
}

function resampleLinear(samples, fromRate, toRate) {
  if (fromRate === toRate) return samples;
  const ratio = fromRate / toRate;
  const outLen = Math.floor(samples.length / ratio);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, samples.length - 1);
    const frac = pos - i0;
    out[i] = samples[i0] * (1 - frac) + samples[i1] * frac;
  }
  return out;
}

function isLowInfoHallucination(text) {
  const core = String(text || '').replace(/[，。？！?!、,.：:；;\s]/g, '');
  return core.length > 0 && core.length <= 2 && /^[我你他她它咱俺嗯啊哦呃额噢唉诶哈呀吧被了]+$/.test(core);
}

class AsrEngine {
  constructor(cfg, modelDir, senseVoiceDir, opts) {
    this.cfg = cfg;
    this.modelDir = modelDir;
    this.senseVoiceDir = senseVoiceDir || '';
    this.disableOffline = !!(opts && opts.disableOffline);
    this.shared = (opts && opts.shared) || null;
    this.rec = null;
    this.stream = null;
    this.lastPartial = '';
    this.ready = false;
    this.offline = undefined; // undefined=未尝试, null=不可用, 对象=可用
    this.offlineErr = null;
    this.uttBuf = []; // 当前句的音频块（仅供终句二次解码）
    this.uttLen = 0;
    this.uttEnergy = 0;
    this.uttPeak = 0;
  }

  _createOnline() {
    const d = this.modelDir;
    return new sherpa.OnlineRecognizer({
      featConfig: { sampleRate: 16000, featureDim: 80 },
      modelConfig: {
        transducer: {
          encoder: path.join(d, 'encoder-epoch-99-avg-1.int8.onnx'),
          decoder: path.join(d, 'decoder-epoch-99-avg-1.int8.onnx'),
          joiner: path.join(d, 'joiner-epoch-99-avg-1.int8.onnx'),
        },
        tokens: path.join(d, 'tokens.txt'),
        numThreads: this.cfg.asr?.numThreads ?? 4,
        provider: 'cpu',
        debug: 0,
      },
      decodingMethod: 'greedy_search',
      maxActivePaths: 4,
      enableEndpoint: 1,
      rule1MinTrailingSilence: this.cfg.asr?.rule1MinTrailingSilence ?? 2.4,
      rule2MinTrailingSilence: this.cfg.asr?.rule2MinTrailingSilence ?? 1.2,
      rule3MinUtteranceLength: this.cfg.asr?.rule3MinUtteranceLength ?? 20,
    });
  }

  init() {
    const t0 = Date.now();
    if (this.shared) {
      if (!this.shared.online) this.shared.online = this._createOnline();
      this.rec = this.shared.online;
    } else {
      this.rec = this._createOnline();
    }
    this.stream = this.rec.createStream();
    this.ready = true;
    this.initMs = Date.now() - t0;
  }

  // SenseVoice 离线模型：存在且未禁用时启用，用于终句二次解码（更强鲁棒性）
  _initOffline() {
    this.offline = null;
    if (this.disableOffline) return;
    if (this.cfg.asr?.senseVoice === false) return;
    const d = this.senseVoiceDir;
    const model = path.join(d, 'model.int8.onnx');
    const tokens = path.join(d, 'tokens.txt');
    if (!d || !fs.existsSync(model) || !fs.existsSync(tokens)) return;
    if (this.shared) {
      if (!this.shared.offlineTried) {
        this.shared.offlineTried = true;
        try {
          const t0 = Date.now();
          this.shared.offline = new sherpa.OfflineRecognizer({
            featConfig: { sampleRate: 16000, featureDim: 80 },
            modelConfig: {
              senseVoice: {
                model,
                language: this.cfg.asr?.senseVoiceLanguage || 'zh',
                useInverseTextNormalization: 1,
              },
              tokens,
              numThreads: this.cfg.asr?.numThreads ?? 4,
              provider: 'cpu',
              debug: 0,
            },
          });
          this.shared.offlineInitMs = Date.now() - t0;
        } catch (e) {
          this.shared.offline = null;
          this.shared.offlineErr = String((e && e.message) || e);
        }
      }
      this.offline = this.shared.offline || null;
      if (this.shared.offlineInitMs != null) this.offlineInitMs = this.shared.offlineInitMs;
      if (this.shared.offlineErr) this.offlineErr = this.shared.offlineErr;
      return;
    }
    try {
      const t0 = Date.now();
      this.offline = new sherpa.OfflineRecognizer({
        featConfig: { sampleRate: 16000, featureDim: 80 },
        modelConfig: {
          senseVoice: {
            model,
            language: this.cfg.asr?.senseVoiceLanguage || 'zh',
            useInverseTextNormalization: 1,
          },
          tokens,
          numThreads: this.cfg.asr?.numThreads ?? 4,
          provider: 'cpu',
          debug: 0,
        },
      });
      this.offlineInitMs = Date.now() - t0;
    } catch (e) {
      this.offline = null;
      this.offlineErr = String((e && e.message) || e);
    }
  }

  hasOffline() {
    if (this.offline === undefined) this._initOffline();
    return !!this.offline;
  }

  // 合并当前句音频并做峰值归一（轻音量放大到 0.7，避免过小音量影响识别）
  _concatNormalized(chunks) {
    let n = 0;
    for (const c of chunks) n += c.length;
    const all = new Float32Array(n);
    let off = 0;
    for (const c of chunks) { all.set(c, off); off += c.length; }
    let peak = 0;
    for (let i = 0; i < n; i++) { const a = Math.abs(all[i]); if (a > peak) peak = a; }
    if (peak > 0.0005 && peak < 0.6) {
      const g = 0.7 / peak;
      for (let i = 0; i < n; i++) all[i] *= g;
    }
    return all;
  }

  _decodeOffline(samples) {
    const st = this.offline.createStream();
    st.acceptWaveform({ samples, sampleRate: 16000 });
    this.offline.decode(st);
    const r = this.offline.getResult(st);
    return ((r && r.text) || '').trim();
  }

  // samples: Float32Array @16k mono
  feed(samples) {
    if (!this.ready) this.init();
    if (!this.stream) this.stream = this.rec.createStream();
    if (samples && samples.length) {
      if (this.uttBuf.length < 400) this.uttBuf.push(samples.slice());
      this.uttLen += samples.length;
      let sum = 0;
      let pk = 0;
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        sum += s * s;
        const a = s < 0 ? -s : s;
        if (a > pk) pk = a;
      }
      this.uttEnergy += sum;
      if (pk > this.uttPeak) this.uttPeak = pk;
    }
    this.stream.acceptWaveform({ samples, sampleRate: 16000 });
    while (this.rec.isReady(this.stream)) this.rec.decode(this.stream);
    const text = this.rec.getResult(this.stream).text || '';
    const out = {};
    if (text !== this.lastPartial) {
      this.lastPartial = text;
      out.partial = text;
    }
    if (this.rec.isEndpoint(this.stream)) {
      const streamFinal = text.trim();
      const uttLen = this.uttLen;
      const uttRms = uttLen > 0 ? Math.sqrt(this.uttEnergy / uttLen) : 0;
      const uttPeak = this.uttPeak;
      let final = streamFinal;
      let finalSrc = 'stream';
      let offlineMs = 0;
      let uttSamples = null;
      // 流式未识别出任何文本时不触发 SenseVoice：它在纯静音/低噪上会反复幻觉出「我。」等单字
      if (streamFinal && uttLen >= 8000) {
        try { uttSamples = this._concatNormalized(this.uttBuf); } catch { uttSamples = null; }
        if (this.offline === undefined) this._initOffline();
        if (this.offline && uttSamples) {
          const t0 = Date.now();
          try {
            const otext = this._decodeOffline(uttSamples);
            offlineMs = Date.now() - t0;
            if (otext && !(isLowInfoHallucination(otext) && streamFinal !== otext)) {
              final = otext;
              finalSrc = 'sensevoice';
            }
          } catch (e) {
            offlineMs = Date.now() - t0;
            this.offlineErr = String((e && e.message) || e);
          }
        }
      }
      this.rec.reset(this.stream);
      this.lastPartial = '';
      this.uttBuf = [];
      this.uttLen = 0;
      this.uttEnergy = 0;
      this.uttPeak = 0;
      out.uttRms = uttRms;
      out.uttPeak = uttPeak;
      out.endpoint = true;
      if (final) {
        out.final = final;
        out.partial = '';
        out.finalSrc = finalSrc;
        out.streamFinal = streamFinal;
        out.offlineMs = offlineMs;
        if (uttSamples) out.uttSamples = uttSamples; // 仅供主进程内声纹聚类，不落盘/不外发
      }
    }
    return out;
  }

  reset() {
    this.lastPartial = '';
    this.uttBuf = [];
    this.uttLen = 0;
    this.uttEnergy = 0;
    this.uttPeak = 0;
    try { if (this.rec) this.stream = this.rec.createStream(); } catch {}
  }

  readWav16k(wavPath) {
    const w = readWavFile(wavPath);
    return resampleLinear(w.samples, w.sampleRate, 16000);
  }
}

module.exports = { AsrEngine, resampleLinear, readWavFile };
