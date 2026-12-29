const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const CONFIG_DIR = path.join(ROOT, 'config');
const CONFIG_PATH = path.join(CONFIG_DIR, 'local.json');

const DEFAULTS = {
  llm: {
    baseUrl: 'https://api.deepseek.com',
    apiKey: '',
    model: 'deepseek-chat',
    temperature: 0.3,
    maxTokens: 800,
  },
  asr: {
    numThreads: 4,
    rule1MinTrailingSilence: 2.4,
    rule2MinTrailingSilence: 1.2,
    rule3MinUtteranceLength: 20,
    // SenseVoice 终句二次解码（模型目录存在时自动启用）
    senseVoice: true,
    senseVoiceLanguage: 'zh',
    // 终句最低能量（RMS）：低于该值视为静音/底噪，丢弃终句，避免无声音时出现识别幻觉
    minFinalRms: 0.0025,
  },
  kb: {
    // 命中判定：常规 (score>=threshold 且 coverage>=minCoverage)
    // 或强匹配 (score>=strongThreshold 且 coverage>=strongMinCoverage，容忍口音/错字导致的覆盖率稀释)
    threshold: 2.0,
    minCoverage: 0.4,
    strongThreshold: 20,
    strongMinCoverage: 0.3,
    // BM25 分数 ≥ 该值（或题面精确包含）视为高置信直中，跳过 LLM 预分析
    confidentScore: 30,
  },
  capture: {
    mic: true, // 同时采集本人麦克风（仅本地识别进入对话上下文/转写，不落盘、不外发）
  },
  speaker: {
    // 逐句声纹聚类（区分不同说话人，匿名标签 A/B/C…）
    enabled: true,
    threshold: 0.55,   // 余弦相似度 ≥ 该值归为同一说话人
    minSeconds: 0.8,   // 短于该时长的句子不做声纹判定
    maxSpeakers: 6,
  },
  context: {
    anchorTtlMs: 240000, // 话题锚点有效期（4 分钟）
  },
  hotkeys: {
    toggle: 'Alt+Q', // 打开/关闭浮窗
    ask: 'Alt+H',    // 聚焦输入框（手动提问）
    pause: 'Alt+P',  // 暂停/继续收音
  },
  paths: {
    modelDir: 'models/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20',
    senseVoiceDir: 'models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17',
    speakerModel: 'models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx',
    kbFile: 'data/kb.json',
    factsFile: 'data/facts.md',
    docMapFile: 'data/docs-map.json',
    sessionsDir: 'data/sessions',
  },
};

function mergeDeep(base, over) {
  const out = Array.isArray(base) ? base.slice() : { ...base };
  for (const k of Object.keys(over || {})) {
    const v = over[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && base && typeof base[k] === 'object' && !Array.isArray(base[k])) {
      out[k] = mergeDeep(base[k], v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function load() {
  let fileCfg = {};
  try {
    if (fs.existsSync(CONFIG_PATH)) fileCfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (e) {
    console.error('[config] parse error:', e.message);
  }
  const cfg = mergeDeep(DEFAULTS, fileCfg);
  if (!cfg.llm.apiKey && process.env.DEEPSEEK_API_KEY) cfg.llm.apiKey = process.env.DEEPSEEK_API_KEY;
  return cfg;
}

function ensureDir() {
  if (!fs.existsSync(CONFIG_DIR)) fs.mkdirSync(CONFIG_DIR, { recursive: true });
}

function writeTemplateIfMissing() {
  ensureDir();
  if (!fs.existsSync(CONFIG_PATH)) {
    const tpl = { llm: { baseUrl: DEFAULTS.llm.baseUrl, apiKey: '', model: DEFAULTS.llm.model } };
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(tpl, null, 2) + '\n', 'utf8');
  }
}

module.exports = { ROOT, CONFIG_PATH, DEFAULTS, load, writeTemplateIfMissing };
