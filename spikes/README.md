# spikes/ 开发期验证脚本（可选）

这些脚本用于在没有会议/麦克风的情况下单独验证底层能力，不是运行应用所必需的。

## `asr-streaming-test.js`

用本机 WAV 文件验证流式 ASR 模型加载与识别（按 0.2s 分块模拟实时输入）。

```bash
node spikes/asr-streaming-test.js [wav路径]
```

默认读取 `models/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20/test_wavs/0.wav`（模型压缩包自带示例音频）。需要先按 README 下载模型。

## `loopback-test/`

用 Electron 验证 Windows 系统回环抓音与 `setContentProtection` 窗口防捕获属性。它是独立的小 Electron 入口，不是主应用的一部分：

```bash
# 先把任意一段语音放在 tmp/test-speech.wav（16k/44.1k 单声道均可，脚本会尝试捕获系统播放声音）
node_modules\electron\dist\electron.exe spikes\loopback-test
```

日志会输出屏幕源、回环音轨标签、采样 RMS、窗口 `GetWindowDisplayAffinity` 返回值；采集到的音频保存到 `tmp/loopback-capture.wav`。`tmp/` 已被 `.gitignore` 忽略。
