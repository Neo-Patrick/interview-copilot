const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const CONFIG_DIR = path.join(ROOT, 'config');
const CONFIG_PATH = path.join(CONFIG_DIR, 'local.json');

const DEFAULTS = {
  llm: {
    baseUrl: 'https://api.deepseek.com',
    apiKey: '',
    model: 'deepseek-flash',
    // 附加到 Chat Completions 请求体的参数；DeepSeek 显式模型默认会思考，这里关闭以保证面试提词首字速度
    extraBody: { thinking: { type: 'disabled' } },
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
    // 云端流式 ASR（方案 A：云端为主 + 本地热备兜底）；仅上传回环面试官音频
    cloud: {
      enabled: false,
      provider: 'dashscope',
      apiKey: '',
      baseUrl: '',                                        // 如 wss://<WorkspaceId>.cn-beijing.maas.aliyuncs.com/api-ws/v1/inference；或填 https host / 主机名
      workspaceId: '',                                    // 未填 baseUrl 时可用业务空间 ID 拼接
      region: 'cn-beijing',
      model: 'fun-asr-realtime',                          // 或 paraformer-realtime-v2
      contextFile: 'data/asr-cloud-context.txt',          // 领域术语上下文（fun-asr-realtime 专用，≤400 字）
      vocabularyId: '',                                   // 可选：预编译热词列表 ID
      maxSentenceSilenceMs: 1300,
      connectTimeoutMs: 8000,
      retryMaxMs: 30000,
      localFallbackDelayMs: 2500,                         // 云端已连接但迟迟没给终句时，用本地终句兜底的等待时长
      cloudActivityGraceMs: 2500,                         // 云端近期仍有 partial/final 活动时，推迟本地兜底判定
      localFinalCooldownMs: 1800,                         // 云端终句后短暂忽略本地终句，避免云端/本地切句不同造成重复
      wsPingIntervalMs: 15000,
      wsPongTimeoutMs: 45000,
    },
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
    pause: 'Alt+Z',  // 暂停/继续收音
  },
  paths: {
    modelDir: 'models/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20',
    senseVoiceDir: 'models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17',
    speakerModel: 'models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx',
    kbFile: 'data/kb.json',
    sceneProfilesFile: 'data/scene-profiles.json',
    pinnedFile: 'data/pinned.json',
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
  if (!cfg.asr.cloud.apiKey && process.env.DASHSCOPE_API_KEY) cfg.asr.cloud.apiKey = process.env.DASHSCOPE_API_KEY;
  if (!cfg.asr.cloud.baseUrl && process.env.DASHSCOPE_BASE_URL) cfg.asr.cloud.baseUrl = process.env.DASHSCOPE_BASE_URL;
  if (process.env.CP_CLOUD_ASR_BASE_URL) cfg.asr.cloud.baseUrl = process.env.CP_CLOUD_ASR_BASE_URL;
  if (process.env.CP_CLOUD_ASR_ENABLED === '1') cfg.asr.cloud.enabled = true;
  if (process.env.CP_CLOUD_ASR_ENABLED === '0') cfg.asr.cloud.enabled = false;
  if (process.env.CP_CLOUD_ASR_MODEL) cfg.asr.cloud.model = process.env.CP_CLOUD_ASR_MODEL;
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
