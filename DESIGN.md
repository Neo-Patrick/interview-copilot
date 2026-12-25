# interview-copilot 设计说明（DESIGN.md）

> 本文件说明工具的定位、边界、红线与整体架构；面向使用者与二次开发者的操作说明、个性化数据生成方法见 [README.md](./README.md)。

## 1. 定位

Windows 11 桌面运行的线上面试提词小工具：

**系统内录会议远端声音 → 本地流式 ASR 转写 → 识别面试官问题 → 题库优先命中，未命中由云端 LLM 结合去敏事实材料生成答案 → 置顶浮窗仅本机展示。**

## 2. 边界与红线

| 维度 | 结论 |
|---|---|
| 形态 | Windows 11 桌面小工具：置顶半透明浮窗 + 系统内录；仅本机、单人使用 |
| 场景 | 本人电脑端线上会议面试 / 模拟面试练习 |
| 音频 | 双路采集：① WASAPI 系统内录（loopback）抓会议远端声音（面试官，可做逐句声纹聚类标 A/B/C）；② 麦克风抓本人声音（标「我」，仅本地识别进入对话上下文，不参与提问触发）。两路音频均只在内存，**不落盘、不出本机** |
| 识别 | 本地流式 ASR（sherpa-onnx，CPU int8）；音频不出本机 |
| 答案 | 题库优先：高置信命中直接展示题库原文要点；未命中/弱命中 → LLM 预分析语境与题库归属 → 命中则展示原文并生成 AI 融合版；不属于题库则用事实材料兜底生成 |
| 发给 LLM | 问题文本 + 去敏事实摘要 + 命中时的题库原文/提纲；**不上传音频**。题库答案与事实材料中不要写入你不希望发送给云端模型的信息 |
| 题库 | 独立本地题库（应用内增删改/启用/标签）；四类题型（fixed / project / mix / knowledge），支持脚本校验与按 id 合并 |
| 记录 | 转写与问答（含来源、耗时、补全理解、话题锚点）按会话存本机 `data/sessions/<时间>/`（md + json），不含音频 |
| 合规 | 仅用于个人练习与表达提示；在真实面试中使用前请确认不违反招聘方规则与平台条款 |

### 红线（绝不做的功能）

1. **仅提示不代答**：只在浮窗显示文本；不自动语音播报、不向会议注入音频或文字、不模拟本人发言。
2. **共享安全**：浮窗默认启用系统内容保护（`setContentProtection` → Windows `WDA_EXCLUDEFROMCAPTURE`），并配全局「应急隐藏」热键。该能力受操作系统与会议软件实现影响，属尽力而为，不承诺绝对不可见。
3. **音频不落盘、不出本机**：仅内存缓冲 → 本地 ASR；会话记录只保存文本，不保存音频。
4. **事实诚实**：LLM 上下文只使用用户提供的事实材料；提示词强制不得编造材料之外的经历、数字与细节；知识题先声明诚实边界；没有把握时直说没做过/不了解。
5. **合规使用**：不提供规避面谈、伪造经历、注入会议或其他绕过面试规则的功能。

## 3. 非目标

- 线下/手机/网页版、多用户、账号、云同步、自动更新与安装包分发
- 多说话人重叠分离、视频/屏幕内容分析
- 屏幕共享状态检测（Windows 无可靠回调，以系统级防捕获 + 应急隐藏热键替代）

## 4. 数据流

```
会议远端声音（扬声器/耳机）                  本人麦克风
        │                                       │
  getDisplayMedia 回环                      getUserMedia
        │  WASAPI loopback（关 AGC/NS/EC）       │（开 AGC/NS/EC 避免回声）
        ▼                                       ▼
  16k 单声道 PCM（AudioContext 重采样）   16k 单声道 PCM
        │                                       │
        ▼                                       ▼
  流式 ASR（zipformer int8）              流式 ASR（同一模型，独立实例）
        │  静音切句                               │
        ├─ SenseVoice 终句二次解码（可选）         ├─ 去重 + 同音纠错
        ├─ 同音纠错 + 叠字去重                     ▼
        ├─ 逐句声纹聚类（可选，A/B/C…）     转写标「我：」
        ▼                                       │
  面试官转写（字幕/会话）                         ▼
        │                                  写入会话 + 对话上下文
        ├─ 疑问句启发式判定 ── 是 ─┐            （不触发提问）
        ▼                          ▼
     写入会话              QA 管线（自动/手动询问）
                                   │
              ┌────────────────────┴───────────────────┐
              │ 1) BM25 高置信直中 → 展示题库原文        │
              │    （knowledge 类 → 现场 AI 生成）      │
              │ 2) 未直中/弱命中 → LLM 语境预分析        │
              │    - 补全省略追问、定位文档锚点          │
              │    - 判断是否属于题库某题变体            │
              │    - 命中 → 展示原文 + 回写变体 + 融合版  │
              │    - 判否 → 事实材料兜底 AI 生成         │
              └─────────────────────────────────────────┘
                                   │
                     会话记录（文本 md+json，不含音频）
```

## 5. 检索与问答流水线

### 5.1 BM25 检索

- 中文按字 bigram 切分，英文/数字按词；索引字段 = 题干×2 + 变体×2 + 标签×2 + 答案；
- BM25（k1=1.2，b=0.75）+ idf 加权覆盖率 + 题面精确包含加分；
- 支持复合问题拆分（按标点/连接词切成子片段分别检索，优先回答先问的部分）；
- 查询侧折叠 ASR 叠字；停用词过滤通用疑问 bigram，降低跨题误命中；
- 高置信直中条件：题面精确包含，或 score ≥ `kb.confidentScore`（默认 30）。

### 5.2 AI 语境预分析

输入：文档地图摘要（`data/docs-map.json`）+ 题库列表（id | 题面）+ 当前话题锚点（上一问/上一答摘要，TTL 默认 4 分钟）+ 最近对话（含「我：」）+ 面试官当前发言。

输出 JSON（短调用）：

```json
{
  "followup": true,
  "anchor": "proj-demo",
  "resolved_question": "补全后的完整问题",
  "belongs": true,
  "kb_id": "mix-demo-1",
  "confidence": 0.9,
  "reason": "≤20字"
}
```

- `resolved_question` 只补主语与语境，不得新增原句与上下文里没有的事实；
- `anchor` 取文档地图中的 id，用于界面显示「话题：…」与会话记录；
- `belongs=true` 且确认到有效题库条目后：展示原文（knowledge 走专门通道）、把新问法回写为变体（≤12 条）、再流式生成 AI 融合版。

### 5.3 四类题库与路由

| type | 含义 | 存储内容 | 命中后的展示 |
|---|---|---|---|
| `fixed` | 固定口径题（自我介绍/离职原因等，可照背） | question / variants / answer / tags | 展示原文 + AI 融合版 |
| `project` | 纯项目事实题 | answer / numbersUsed / factsRef | 展示原文 + AI 融合版 |
| `mix` | 八股 + 项目事实结合题 | answer / numbersUsed / factsRef | 展示原文 + AI 融合版 |
| `knowledge` | 纯知识/八股题 | **只存** boundary（诚实边界）+ outline（要点提纲），answer 为空 | 不展示原文；用 boundary + outline + facts 现场流式生成，徽标「知识题 · AI 生成」 |

### 5.4 答案生成

- **AI 融合版**：确认命中题库后，把「题库原文（剔除内部备注）+ 事实材料 + 问题」交给 LLM，生成第一人称口语稿；原文与融合版上下分栏展示。
- **通用 AI 生成**：不属于题库的问题，用「事实材料 + 最近对话 + 问题」生成；提示词要求不得编造事实材料之外的经历、数字或细节。
- **知识题生成**：用 KNOWLEDGE_SYSTEM + boundary + outline + facts 生成，开头必须遵守诚实边界（仅概念/无实战时先坦率说明），不可包装成做过。

## 6. 技术选型

| 组件 | 选型 | 说明 |
|---|---|---|
| 壳 | Electron 45（Node 20+） | 浮窗、全局快捷键、setContentProtection、回环音频授权 |
| 系统内录 | Chromium `getDisplayMedia` 回环（`audio: 'loopback'`） | 通过 `session.setDisplayMediaRequestHandler` 授权，免用户选择器 |
| 本地 ASR | `sherpa-onnx-node@2.0.4` + 流式双语 zipformer int8 | 流式字幕；SenseVoice int8 做终句二次解码（可选） |
| 声纹聚类 | sherpa-onnx `SpeakerEmbeddingExtractor` + Campplus 模型（可选） | 逐句 embedding 与质心余弦相似度聚类，匿名标签 A/B/C… |
| 检索 | 自实现 BM25（中文 char bigram，无需分词依赖） | 毫秒级，命中阈值可配置 |
| LLM | OpenAI 兼容 Chat Completions，默认 DeepSeek | `baseUrl` / `model` / `apiKey` 存 `config/local.json`（不入库） |
| 存储 | 本机 JSON / Markdown（`data/`） | 题库、事实、文档地图、会话记录与配置分离 |

## 7. 数据与隐私

- **不离开本机**：两路音频（仅内存）、模型文件、会话记录、个人资料底稿、`config/local.json`。
- **会发往所配置的 LLM 服务**：问题文本、`data/facts.md`、命中题库时的题库答案或 knowledge 提纲、文档地图摘要、最近对话文本、以及 `config/local.json` 中配置的 API Key（作为请求鉴权）。
- **不会发送**：音频、原始 WAV、未命中的完整会话文件、profile 底稿文件本身（除非你自己写进了 facts/kb）。
- 所有个人数据文件默认被 `.gitignore` 忽略，公开仓库只包含代码、通用模板与虚构演示数据。

## 8. 目录约定

```
interview-copilot/
├─ README.md            # 使用说明 + 个性化数据生成方法
├─ DESIGN.md            # 本文件
├─ src/
│  ├─ main/             # 主进程：窗口/权限/ASR/声纹/检索/QA/会话/配置
│  ├─ preload/          # contextBridge 安全桥
│  └─ renderer/         # 浮窗 UI、双路采集、题库管理
├─ scripts/             # 初始化/合并/校验/清理脚本
├─ prompts/             # 从个人资料生成 facts/docs-map/四类题库的通用提示词
├─ templates/           # 虚构演示数据与文档模板（可入库）
├─ config/              # local.example.json（入库）、local.json（运行时生成，忽略）
├─ data/                # 运行时个人数据（忽略）、README.md
├─ models/              # 本地 ASR/声纹模型（自行下载，忽略）
├─ spikes/              # 开发期回环/ASR 尖峰验证脚本（可选）
└─ start.bat            # Windows 启动入口
```

## 9. 参考开源项目与许可证说明

本项目为解决个人模拟面试练习需求从零实现；设计阶段参考了以下开源项目的思路与架构，在此致谢：

- JWM0203/MeetingCopilot（Apache-2.0）：内容保护、ASR 隔离与检索思路
- caTTo1in/EchoMind（MIT）：检索 + 出处引用体验、离线识别断句思路
- innovatorved/realtime-interview-copilot（Apache-2.0）：VAD 与全局快捷键布局思路
- TechyCSR/OpenCluely（MIT）：本地离线识别与密钥管理思路
- sohzm/cheating-daddy（GPL-3.0）、iamsrikanthnani/pluely（GPL-3.0）：仅参考思路，未使用其代码

如后续引入第三方代码片段，请保留其原始版权与许可证声明。Electron、sherpa-onnx-node 及本地模型（zipformer、SenseVoice、Campplus）分别遵循各自许可证；本仓库不分发模型二进制，请从官方渠道下载。

## 10. 已知限制

- 内容保护（`WDA_EXCLUDEFROMCAPTURE`）为尽力而为，不同 Windows 版本、会议软件共享方式下表现可能不同；请用应急隐藏热键兜底。
- 本地流式小模型对术语、口音、弱嗓音仍有误差：已做叠字去重、同音纠错、SenseVoice 二次解码；关键问题可用底部输入框手动输入。
- 自动提问基于疑问词/引导语启发式，可能误触发或漏触发；手动输入始终可用。
- 声纹聚类只给匿名标签（A/B/C），不识别真实身份，不支持重叠说话，音色相近可能并成一人。
- 语境补全与题库归属依赖 LLM 预分析（需配置 API Key）；无 Key 时仅保留 BM25 题库直中链路。
- LLM 生成内容需要使用者自行判断与把关；事实诚实依赖 `facts.md` 与题库的准确性。
