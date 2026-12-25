// Spike 2: sherpa-onnx-node streaming ASR on a wav file (simulates realtime 0.2s chunks)
const path = require('path');
const sherpa = require('sherpa-onnx-node');

const root = path.resolve(__dirname, '..');
const modelDir = path.join(root, 'models', 'sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20');
const wavPath = process.argv[2] || path.join(modelDir, 'test_wavs', '0.wav');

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

const t0 = Date.now();
const recognizer = new sherpa.OnlineRecognizer({
  featConfig: { sampleRate: 16000, featureDim: 80 },
  modelConfig: {
    transducer: {
      encoder: path.join(modelDir, 'encoder-epoch-99-avg-1.int8.onnx'),
      decoder: path.join(modelDir, 'decoder-epoch-99-avg-1.int8.onnx'),
      joiner: path.join(modelDir, 'joiner-epoch-99-avg-1.int8.onnx'),
    },
    tokens: path.join(modelDir, 'tokens.txt'),
    numThreads: 2,
    provider: 'cpu',
    debug: 0,
  },
  decodingMethod: 'greedy_search',
  maxActivePaths: 4,
  enableEndpoint: 1,
  rule1MinTrailingSilence: 2.4,
  rule2MinTrailingSilence: 1.2,
  rule3MinUtteranceLength: 20,
});
console.log('init ms:', Date.now() - t0);

const wave = sherpa.readWave(wavPath);
let samples = resampleLinear(wave.samples, wave.sampleRate, 16000);
console.log('wav:', path.basename(wavPath), 'rate:', wave.sampleRate, '->16k samples:', samples.length, 'dur(s):', (samples.length / 16000).toFixed(2));

const stream = recognizer.createStream();
const chunk = 3200; // 0.2s @16k
let lastText = '';
const t1 = Date.now();
let firstTextMs = -1;
for (let off = 0; off < samples.length; off += chunk) {
  stream.acceptWaveform({ samples: samples.subarray(off, Math.min(off + chunk, samples.length)), sampleRate: 16000 });
  while (recognizer.isReady(stream)) recognizer.decode(stream);
  const text = recognizer.getResult(stream).text;
  if (text && text !== lastText) {
    if (firstTextMs < 0) firstTextMs = Date.now() - t1;
    lastText = text;
    console.log('  partial:', text);
  }
  if (recognizer.isEndpoint(stream)) {
    console.log('  ENDPOINT:', text);
    recognizer.reset(stream);
    lastText = '';
  }
}
// tail padding to flush (0.66s silence)
stream.acceptWaveform({ samples: new Float32Array(Math.round(0.66 * 16000)), sampleRate: 16000 });
while (recognizer.isReady(stream)) recognizer.decode(stream);
const finalText = recognizer.getResult(stream).text;
if (finalText) console.log('  tail:', finalText);
const wall = Date.now() - t1;
console.log('wall ms:', wall, 'audio dur ms:', Math.round(samples.length / 16), 'RTF:', (wall / (samples.length / 16)).toFixed(3), 'firstTextMs:', firstTextMs);
