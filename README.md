# interview-copilot

Windows 11 线上面试提词浮窗小工具：**系统内录 + 麦克风双路采集 → 本地流式 ASR（可选云端 ASR 为主 + 本地热备）→ 疑问句识别 → 题库优先命中 / OpenAI 兼容 LLM 兜底 → 置顶浮窗仅本机展示**。

- 音频只在内存中处理，不落盘；**默认只用本地识别**，开启可选云端 ASR 后仅回环面试官音频发送至所配置的云服务，麦克风仍只在本地处理；
- **启动停在开始页**：不采集音频、不处理音频、不建立云端任务；点击「开始面试」后才开始收音与识别（`Alt+Z`/⏸ 仅面试中暂停/继续，标题栏「结束面试」回到开始页）；
- 题库命中直接展示原文并流式生成口语融合版；未命中用去敏事实材料由大模型生成；
- 支持四类题库（固定口径 / 纯项目事实 / 八股结合项目 / 纯知识题现场生成）、追问语境补全、话题锚点、逐句声纹说话人区分；
- 顶部「记录」tab 按时间倒序查看历史场次（转写 + 问答详情），支持导出 Markdown/JSON 与二次确认后移入回收站删除；
- 个性化数据（题库、事实卡、文档地图、简历材料）默认不入库，本 README 给出**从零生成自己数据**的完整可复现方法。

> **合规提示**：本工具仅用于个人模拟面试与表达练习，只做本机文本提示，不自动播报、不向会议注入内容、不代替本人回答。在真实面试中使用前，请确认不违反招聘方规则与会议平台条款。屏幕保护能力受操作系统与会议软件实现影响，属尽力而为。

---

## 目录

1. [功能特性](#功能特性)
2. [环境要求](#环境要求)
3. [快速开始](#快速开始)
4. [模型下载](#模型下载)
5. [个性化数据生成方法（从零复现）](#个性化数据生成方法从零复现)
6. [数据结构与 Schema](#数据结构与-schema)
7. [界面操作](#界面操作)
8. [双路采集与识别增强](#双路采集与识别增强)
9. [配置说明](#配置说明)
10. [目录结构](#目录结构)
11. [联调、自检与故障排查](#联调自检与故障排查)
12. [隐私边界与已知限制](#隐私边界与已知限制)
13. [参考与许可证](#参考与许可证)

---

## 功能特性

- **双路采集**：系统回环抓会议远端声音（标「面试官」/说话人 A/B/C），麦克风抓本人声音（标「我：」，只进入对话上下文，不触发提问）；回环轨道中断/设备切换时自动重连。
- **本地流式 ASR**：`sherpa-onnx-node` + 流式双语 zipformer int8；两路终句均支持 SenseVoice int8 二次解码（可关闭），提高沙哑/鼻音/快语速下准确率。
- **可选云端 ASR**：支持阿里云百炼 DashScope 实时语音识别（默认 `fun-asr-realtime`，可改 `paraformer-realtime-v2`），采用「云端流式为主 + 本地引擎热备自动兜底」；仅回环面试官音频上云，云端异常自动切回本地；关闭时完全本地运行。
- **识别增强**：叠字去重（保护「说说/讲讲/谢谢」等正常叠词）、同音纠错词典（`data/asr-fixes.json`）、音频峰值归一、空静音/低能量终句门控（避免无声时幻觉出「我」等单字）、回环断流自动重连。
- **说话人区分（可选）**：逐句声纹 embedding 与质心余弦相似度聚类，匿名标签 A/B/C。
- **三层问答管线**：
  1. BM25 高置信直中（毫秒级展示题库原文）；
  2. 弱命中/未命中 → LLM 语境预分析（补全省略追问、定位文档锚点、判断是否题库变体/某题）；
  3. 不属于题库 → 用 `facts.md` 事实材料兜底生成；确认命中题库的题再流式生成「AI 融合版」。
- **context 补全**：结合文档地图（`docs-map.json`）+ 最近对话 + 当前话题锚点，把「它」「这块」「那为什么」这类追问补全为完整问题再检索/生成。
- **四类题库**：`fixed`（固定口径）、`project`（纯项目事实）、`mix`（八股+项目事实）、`knowledge`（纯知识题，只存诚实边界与要点提纲，命中时现场 AI 生成）。题库支持应用内增删改/启用/搜索，新问法自动回写变体。
- **动态场景**：题目可标记适用公司 / 轮次 / 技术方向，再在「场景」页保存场景预设（维度 + 题型范围 + 停用题目 + 场景专属题）。开始页选择场景后按该场景过滤题库并显示可用题数，开始面试后场景锁定，会话记录保存场景信息。
- **固定题快捷条**：在题库中可固定任意数量题目并支持「仅看固定」筛选；面试提词区顶部默认平铺前 3 道固定题，点一下直接提问，超出部分折叠为「更多固定题」滚动面板；固定列表保存于 `data/pinned.json`。
- **会话留痕**：转写与问答记录保存为 `data/sessions/<时间>/session.json` 与 `transcript.md`（只含文本，不含音频）。

---

## 环境要求

- Windows 11 x64
- Node.js 22.12+ 与 npm（本项目开发时使用 Node 22.23 / npm 10.9；Electron 45 依赖要求 Node 22.12+）
- 可访问大模型 API 的网络（默认 DeepSeek；也可填任意 OpenAI 兼容服务；不配 Key 时仅题库 BM25 链路可用）
- 使用可选云端 ASR 时，还需可访问所配置的实时语音服务（默认阿里云百炼 DashScope）
- 建议有可用的扬声器/耳机与麦克风

---

## 快速开始

```bash
# 1. 获取代码（GitHub 仓库地址替换为你的实际地址）
git clone <你的仓库地址> interview-copilot
cd interview-copilot

# 2. 安装依赖
npm install

# 3. 下载模型到 models/（见下一节，必需流式模型；SenseVoice 与声纹模型可选）

# 4. 用虚构示例数据初始化本地配置与 data/
npm run init-data

# 5. 编辑 config/local.json，填入你的 LLM apiKey（不配也可以先跑题库链路：
#    fixed / project / mix 的 BM25 直中仍可用；knowledge 题与 AI 融合版/兜底生成需要 Key）
#    默认模型 deepseek-flash + extraBody 关闭思考模式；也可用环境变量 DEEPSEEK_API_KEY
#    需要更高准确率时再按「云端流式 ASR（可选）」配置 asr.cloud

# 6. 启动（推荐双击 start.vbs 无黑框启动；start.bat 为兼容入口，也可 npm start）
npm start
```

启动后屏幕正中弹出浮窗，停在**「面试准备」开始页**（状态点灰色=待开始；不采集回环/麦克风、不处理音频、不建立云端连接）。本地模型会在开始页分阶段异步预热：按钮显示「正在准备本地模型…」并禁用（通常约 3~4 秒，依次加载离线识别、流式识别与声纹模型），预热完成后按钮变为「开始面试」；点击后才开始采集与识别（状态点绿色=收音中），云端 ASR 也在此刻才建立连接；面试结束后点击标题栏「结束面试」停止收音/断开云端并回到开始页。顶部「记录」tab 可查看已结束场次的历史记录。底部输入框在面试中可用，可手动输入问题。第一次使用建议按 README 的「个性化数据生成方法」把示例数据替换成自己的资料。

没有真实数据时，示例数据包含 4 条虚构题（fixed / project / mix / knowledge 各 1 条），可以先用它熟悉界面和链路。

---

## 模型下载

模型二进制体积较大且各自有许可证，**不随仓库分发**。请从 sherpa-onnx 官方 release 下载并放到以下路径（目录名需一致；若修改了目录名，请同步修改 `config/local.json` 的 `paths`）。

| 用途 | 必需 | 官方下载地址 | 放置位置 | 必需文件 |
|---|---|---|---|---|
| 流式双语 ASR（zipformer int8） | 是 | https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20.tar.bz2 | `models/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20/` | `encoder-epoch-99-avg-1.int8.onnx`、`decoder-epoch-99-avg-1.int8.onnx`、`joiner-epoch-99-avg-1.int8.onnx`、`tokens.txt` |
| SenseVoice int8（终句二次解码） | 否（推荐） | https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17.tar.bz2 | `models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/` | `model.int8.onnx`、`tokens.txt` |
| Campplus 声纹（说话人聚类） | 否（推荐） | https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx | `models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx` | 该 `.onnx` 单文件 |

PowerShell 7 示例：

```powershell
mkdir models
curl.exe -L -o models\zipformer.tar.bz2 "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20.tar.bz2"
tar -xjf models\zipformer.tar.bz2 -C models

curl.exe -L -o models\sensevoice.tar.bz2 "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17.tar.bz2"
tar -xjf models\sensevoice.tar.bz2 -C models

curl.exe -L -o models\3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx"
```

说明：

- Windows 11 自带的 `tar` 一般可直接解压 `.tar.bz2`；若不可用请用 7-Zip 解压，确保解压后的目录位于 `models/` 下。
- 如果暂时不下载 SenseVoice / 声纹模型：应用会自动降级（日志提示不可用），也可以在 `config/local.json` 显式关闭：`"asr": { "senseVoice": false }`、`"speaker": { "enabled": false }`。
- 若下载缓慢，可使用 GitHub release 镜像/代理，但请从可信渠道获取并自行校验文件。
- 模型许可证归各模型发布方所有，请遵守其许可条款。

---

## 个性化数据生成方法（从零复现）

本工具的效果取决于你自己的数据：简历/项目事实、题库、文档地图。下面是一套**通用、可复现**的流程，任何人都可以按顺序生成自己的个性化数据；`prompts/` 目录提供了每一步可直接复制的提示词。

### 数据流与文件职责

| 文件 | 作用 | 是否发送给 LLM | 生成方式 |
|---|---|---|---|
| `data/profile/resume.md` · `self-intro.md` · `projects.md` | 你的原始资料底稿（项目事实、自我介绍稿、简历要点） | 否（除非你手动写入 facts/kb） | 自己编写/整理，可参考 `templates/profile/` |
| `data/facts.md` | 去敏事实摘要，AI 兜底与融合版的事实依据 | **是**（每次问答相关调用） | 步骤 2 生成 |
| `data/docs-map.json` | 话题锚点索引：id / title / summary，用于语境补全与话题定位 | **是**（仅摘要行） | 步骤 3 生成 |
| `data/kb.json` | 四类题库：fixed / project / mix / knowledge；可选 `scope` 标记适用公司/轮次/技术方向 | 命中时发送答案或提纲 | 步骤 4~7 生成/合并 |
| `data/scene-profiles.json` | 场景预设（公司/轮次/方向 + 题型范围/停用/专属题）与当前选择 | 否（仅用于筛选题库） | 应用「场景」tab 管理，或从 `templates/scene-profiles.example.json` 初始化 |
| `data/pinned.json` | 固定题 id 列表（不限数量，按添加顺序展示在提词区快捷条） | 否 | 应用「题库」tab 点击「固定」；或从 `templates/pinned.example.json` 初始化 |
| `data/asr-fixes.json` | ASR 同音纠错词典（可选） | 否 | 步骤 8 维护 |
| `data/asr-cloud-context.txt` | 可选：云端 ASR 领域术语上下文（≤400 字，单行） | 仅开启云端 ASR 时发给云 ASR | 按需手工创建 |
| `config/local.json` | API Key、模型、阈值、快捷键 | 仅 API Key 作为请求头 | 从示例复制后填写 |
| `data/sessions/` | 每场面试（点击开始→结束）的转写与问答记录（文本，含 `startedAt/endedAt`）；可在「记录」tab 浏览/导出/删除 | 否 | 应用运行时生成 |

> **隐私底线**：`facts.md`、题库答案、`knowledge` 提纲、文档地图摘要与最近对话文本会发送给你配置的大模型服务；音频默认只在本地内存处理，开启云端 ASR 后仅回环面试官音频发送至所配置的语音服务（麦克风不上传）。请按你的隐私要求对 `facts.md` 与题库去敏。

### 生成顺序总览

```
templates/ 示例数据
   │
   ▼
[1] 编写 data/profile/{resume,self-intro,projects}.md（真实底稿）
   │
   ▼
[2] prompts/01-profile-to-facts.md  → data/facts.md（去敏事实卡+诚实边界）
   │
   ▼
[3] prompts/02-docs-map.md          → data/docs-map.json（8~20 个话题锚点）
   │
   ▼
[4] prompts/03-kb-fixed.md          → data/kb-fixed.json    ┐
[5] prompts/04-kb-project.md        → data/kb-project.json  ├─ merge-kb.js → data/kb.json
[6] prompts/05-kb-mix.md            → data/kb-mix.json      ┘
   │
   ▼
[7] prompts/06-kb-knowledge.md      → data/kb-knowledge.json → add-knowledge.js
   │
   ▼
[8] （可选）prompts/07-asr-fixes.md → data/asr-fixes.json
   │
   ▼
[9] node scripts/validate-kb.js（errors=0, warns=0）
   │
   ▼
[10] npm start → 手动/语音自测 → 按会话复盘持续更新
```

> 每条提示词的完整可复制文本在 `prompts/NN-*.md` 中；生成后都要**人工复核数字、口径与诚实边界**。任何大模型（DeepSeek/OpenAI 兼容接口/本地模型）均可使用；使用本地编码 agent 扫描项目目录时请遵守第 5 步的保密要求。

### Step 1：准备个人资料底稿（`data/profile/`）

参考 `templates/profile/` 新建三份文档（可沿用示例结构，替换为真实信息）：

- `resume.md`：基本信息、技能、工作经历、项目要点；
- `self-intro.md`：1 分钟 / 2 分钟自我介绍；
- `projects.md`：每个项目的背景与目标、我的职责、关键方案与取舍、结果与数字（保留原始口径）、诚实边界。小节标题记下来，供后续 `factsRef` 引用（如 `projects.md#order-service`）。

**要点**：数字一定写清口径（约/峰值/工作日口径/上线后），没有把握的不要写；把「没做过/只了解概念」单独列出来，后面会进入 `facts.md` 的诚实边界。

### Step 2：生成去敏事实卡（`data/facts.md`）

使用 [`prompts/01-profile-to-facts.md`](./prompts/01-profile-to-facts.md)：

- 输入：步骤 1 的三份资料全文；
- 输出：Markdown 结构的 `facts.md`（基本信息 / 工作经历 / 技术栈 / 代表项目 / 关键实现细节 / 诚实边界）；
- 人工复核：逐条核对数字与口径、职责是否归属自己；删除手机号、邮箱、身份证、住址、客户机密等敏感信息（姓名用「候选人」或最小信息）；
- 同步：简历/项目事实有变化时，这里和题库都要更新。

### Step 3：生成文档地图（`data/docs-map.json`）

使用 [`prompts/02-docs-map.md`](./prompts/02-docs-map.md)：

- 输入：`facts.md` 与 `data/profile/` 三份资料（可先给摘要）；
- 输出：JSON `{ version: 1, updatedAt, docs: [{ id, kind, title, file, summary }] }`；
- 设计：8~20 个锚点（简历、自我介绍、每个代表作一个项目锚点、3~8 个常被追问的专题）；summary 60~180 字，覆盖关键词、口语说法、关键数字与诚实边界；`id` 用小写英文/短横线；`file` 指向 `data/profile/` 真实文件；
- 人工复核：`JSON.parse` 通过、id 唯一；可把提示词插件的锚点 id 与题库的 `factsRef` 对齐。

### Step 4：生成 fixed 类题库（固定口径题）

使用 [`prompts/03-kb-fixed.md`](./prompts/03-kb-fixed.md)：

- 输入：已有问答稿/模拟面试回答稿；
- 输出：`data/kb-fixed.json`（`fixed` 类条目）；
- 要点：自我介绍、离职原因、期望薪资、职业规划等可直接照背题；答案第一人称口语稿，180~320 字、2~4 个要点；追问逐条写成 `- 追问 N：问题 → 加答：一句话回答`（界面会折叠）；删除内部备注与「问：/答：/变体：」脚手架；
- 合并：`node scripts/merge-kb.js data/kb-fixed.json`；也可直接在应用「题库」页逐条录入。

### Step 5：生成 project 类题库（纯项目事实题）

使用 [`prompts/04-kb-project.md`](./prompts/04-kb-project.md)：

- 事实优先级：`facts.md`/`projects.md` 最高；其次是你提供的项目文档或只读项目目录；不得引入两者之外的经历、数字或技术细节；材料冲突时列出来待你确认；
- **保密提醒**：如果用本地编码 agent 扫描公司项目代码，请先确认公司规定是否允许；不要上传密钥、配置密码、个人数据或无关文件；不能开放源码时用整理好的项目文档即可；
- 输出：`data/kb-project.json`，建议 8~15 题，覆盖项目总览（2~3）、核心设计与难点（3~6）、数字与结果（1~2）、线上问题/边界（1~3）；
- 字段：`numbersUsed`（答案中用到的数字/口径，必须逐字出现在 `answer`）、`factsRef`（指向 `projects.md#小节` 或其他资料路径）；
- 合并：`node scripts/merge-kb.js data/kb-project.json`。

### Step 6：生成 mix 类题库（八股 + 项目事实）

使用 [`prompts/05-kb-mix.md`](./prompts/05-kb-mix.md)：

- 输入：`facts.md`、`projects.md`、已生成的 project 题库；
- 输出：`data/kb-mix.json`，5~10 题，主题聚焦项目真实接触过的方向（消息队列/缓存/数据库/并发/框架/分布式/前端等）；
- 每题三段式：1. 原理/通用方案；2. 我项目里的真实做法（数字逐字保留口径）；3. 诚实边界（没做过/仅概念/无大流量实战绝不包装）；
- 合并：`node scripts/merge-kb.js data/kb-mix.json`。

### Step 7：生成 knowledge 类题库（纯知识题，现场 AI 生成）

使用 [`prompts/06-kb-knowledge.md`](./prompts/06-kb-knowledge.md)：

- 输入：project/mix 题库 JSON + `facts.md`；
- 输出：`data/kb-knowledge.json`，5~15 题；每条只含：
  - `question` / `variants` / `tags`
  - `boundary`（诚实边界，按你的真实水平写：仅概念／仅基础使用／有实战范围）
  - `outline`（80~200 字要点提纲：定义/原理、方案对比、取舍、与项目衔接的一句）
  - `answer: ""`（必须为空）
  - `sourceRef`（关联的 project/mix id）、`source`、`enabled`
- 入库（幂等，会替换所有旧 knowledge 条目）：
  ```bash
  node scripts/add-knowledge.js
  node scripts/validate-kb.js
  ```
- 运行时：命中 knowledge 题不展示固定原文，而是用 `boundary + outline + facts` 调 LLM 现场生成，界面徽标显示「知识题 · AI 生成」。

### Step 8：维护 ASR 纠错词典（可选）

参考 [`prompts/07-asr-fixes.md`](./prompts/07-asr-fixes.md)：

- `data/asr-fixes.json` 格式：`{ "fixes": [["误识别", "正确"], ...] }`；
- 规则：数组顺序依次替换（长词在前）；英文不区分大小写；仅收录反复出现、明确同音/近音、不易误伤日常表达的词对（不建议单字或常见短词）；
- 来源：每次练习后对照 `data/sessions/<时间>/transcript.md` 的误识别；改完重启应用生效。

### Step 9：校验题库

```bash
node scripts/validate-kb.js
```

校验内容：

- schema：id 唯一、type 合法、question 非空、variants 非空（warn）、fixed/project/mix 有 answer、knowledge 有 boundary 且 answer 为空；
- 元信息泄漏：answer 中不得出现「不照背」「代码核实」「内部备注」等内部说明；
- `numbersUsed`：必须在同一题 `answer` 中出现；并尝试在 `facts.md` / `profile/*.md` 中溯源（未命中会提示，如数字来自代码/其他资料需人工确认）；
- 与 `fixed` 题干查重（bigram Jaccard > 0.55 提示相似）。

通过标准：`errors=0` 且 `warns=0`（`softNotes` 只是中文数词表述差异人工确认；未溯源清单只是提示，不等于失败）。

### Step 10：启动自测与持续迭代

1. 把 `config/local.json` 的 `apiKey` 填好（或使用环境变量 `DEEPSEEK_API_KEY`），启动 `npm start` 或双击 `start.vbs`（`start.bat` 兼容）；
2. 在底部输入框依次输入你的 fixed / project / mix / knowledge 题，观察：
   - fixed/project/mix：徽标显示题库命中，展示原文，并在下方流式出现「AI 融合版」；
   - knowledge：徽标显示知识题生成中，最后显示「知识题 · AI 生成」及耗时；
   - 追问/省略句：题面下方出现「理解为：… · 话题：…」；
   - 未命中题：用事实材料生成，检查是否遵守诚实边界、没有编造。
3. 新问法确认命中某题后会自动写入该题 `variants`（≤12 条），下次可 BM25 直中；训练后可在 `data/kb.json` 看到新变体；
4. 每次会话后查看 `data/sessions/<时间>/transcript.md`：整理新问法→补变体、补充事实→更新 `facts.md` 与题库、对照误识别→更新 `asr-fixes.json`；
5. 持续保持 `npm run validate` 通过。

---

## 数据结构与 Schema

### `data/kb.json`（version 2）

```json
{
  "version": 2,
  "updatedAt": "2026-12-24T00:00:00.000Z",
  "items": [ /* 条目数组 */ ]
}
```

四类条目的字段：

| 字段 | 适用类型 | 说明 |
|---|---|---|
| `id` | 全部 | 唯一 id（如 `fixed-1`、`proj-demo-1`、`mix-demo-1`、`k-demo-1`） |
| `type` | 全部 | `fixed` / `project` / `mix` / `knowledge` |
| `question` | 全部 | 题面（面试官最自然的问法） |
| `variants` | 全部 | 常见口语变体数组；应用学习到的新问法会写回这里 |
| `tags` | 全部 | 1~3 个短标签 |
| `answer` | fixed/project/mix | 第一人称口语稿；可直接展示。支持追问折叠行 `- 追问 N：问题 → 加答：回答`；knowledge 必须为空字符串 |
| `numbersUsed` | project/mix（可选） | 答案中的数字/口径列表，必须逐字出现在 `answer` |
| `factsRef` | project/mix（可选） | 事实出处数组（如 `projects.md#小节`） |
| `boundary` | knowledge | 诚实边界（必填） |
| `outline` | knowledge | 要点提纲（建议必填） |
| `sourceRef` | knowledge（可选） | 提取来源的 project/mix id 数组 |
| `source` | 全部 | 来源标记（如 `demo`/`manual`/`generated:project`） |
| `enabled` | 全部 | 是否启用（默认 true） |
| `scope` | 全部（可选） | 适用维度：`companies` / `rounds` / `directions` 字符串数组；留空或 `*` 表示该维度不限，多个值之间为“或”，不同维度之间为“且” |

示例条目见 `templates/kb.example.json`（四类各一条虚构示例）。追问格式说明：

```text
1. 先给结论或总述。
2. 分点展开……
- 追问 1：为什么这样做？ → 加答：一句话回答。
- 追问 2：还有什么方案？ → 加答：另一句回答。
```

### `data/scene-profiles.json`（version 1，可选）

场景预设：按公司、轮次、技术方向筛选题目，并可限定题型范围、停用某些题目或添加仅该场景可用的专属题。

```json
{
  "version": 1,
  "activeProfileId": "scene-demo",
  "profiles": [
    {
      "id": "scene-demo",
      "name": "示例公司 · 一面 · Java 后端",
      "company": "示例公司",
      "round": "一面",
      "direction": "Java 后端",
      "types": [],
      "disableIds": ["fixed-demo-1"],
      "extraItems": [
        {
          "id": "extra-demo-1",
          "type": "fixed",
          "question": "为什么选择我们公司？",
          "variants": ["为什么想加入我们"],
          "tags": ["动机"],
          "answer": "示例回答（请替换为真实内容）",
          "source": "scene:scene-demo",
          "enabled": true
        }
      ]
    }
  ]
}
```

- 场景匹配：题目在某个维度未设置 `scope` 时视为通用；设置后必须与该场景对应维度一致（同一维度多个值任一匹配）。场景字段留空表示该维度不限制。
- `types` 为空数组表示全部题型；可填 `fixed` / `project` / `mix` / `knowledge` 的子集。
- `disableIds` 为该场景下额外停用的题库条目 id；`extraItems` 为场景专属题（字段同题库条目；若 id 与题库条目相同则覆盖该条目的答案，适合公司定制回答）。
- 开始面试后场景选择被锁定（主进程拒绝切换/修改），会话的 `session.json` 与 `transcript.md` 会记录场景快照。

### `data/pinned.json`（version 1，可选）

```json
{
  "version": 1,
  "ids": ["fixed-demo-1", "proj-demo-1"]
}
```

固定数量不限；面试提词区顶部默认平铺前 3 道当前场景可见的固定题，其余折叠为「更多固定题」面板（可滚动、直接点击提问或取消固定）。场景切换后不可见的固定题仍保留在列表中，回到对应场景/全部题库时恢复显示；题库页可开启「仅看固定」集中管理。

### `data/docs-map.json`

```json
{
  "version": 1,
  "updatedAt": "2026-12-24",
  "docs": [
    {
      "id": "proj-demo",
      "kind": "project",
      "title": "项目·示例项目",
      "file": "data/profile/projects.md",
      "summary": "关键词、口语说法、关键数字与口径、诚实边界……"
    }
  ]
}
```

### `data/asr-fixes.json`

```json
{
  "fixes": [
    ["误识别词", "正确词"],
    ["RAPILL", "RocketMQ"]
  ]
}
```

### `data/sessions/<场次>/session.json` 与 `transcript.md`

每场「开始面试 → 结束面试」生成独立目录（同名自动加 `_2` 后缀），`session.json` 结构：

```json
{
  "startedAt": "2026-12-29T12:00:00.000Z",
  "endedAt": "2026-12-29T12:30:00.000Z",
  "transcript": [{ "at": "...", "role": "interviewer|candidate", "speaker": "A|null", "text": "..." }],
  "qa": [{ "at": "...", "question": "...", "resolved": "...", "anchor": "...", "source": "kb|fusion|knowledge|llm|miss", "answer": "...", "ms": 12 }]
}
```

应用内「记录」tab 只列出**已结束且有内容**（转写或问答至少 1 条）的场次，按开始时间倒序；当前进行中的场次不列出；空记录与非会话文件忽略；旧记录缺少 `endedAt` 时仍按历史记录展示（不显示时长）。详情页可「导出 Markdown」「导出 JSON」，删除为二次确认后移入系统回收站。

### `config/local.json`

只放个人配置（其余默认值见「配置说明」）：

```json
{
  "llm": {
    "baseUrl": "https://api.deepseek.com",
    "apiKey": "sk-你的Key",
    "model": "deepseek-flash",
    "extraBody": { "thinking": { "type": "disabled" } }
  },
  "asr": {
    "cloud": {
      "enabled": false,
      "provider": "dashscope",
      "apiKey": "",
      "model": "fun-asr-realtime"
    }
  }
}
```

`llm.apiKey` 留空时可用环境变量 `DEEPSEEK_API_KEY`；`asr.cloud.apiKey` 留空时可用 `DASHSCOPE_API_KEY`。`config/local.json` 已被 `.gitignore` 忽略，**不要提交**。开启云端 ASR 的完整字段与数据边界见下文「云端流式 ASR（可选）」与「配置说明」。

---

## 界面操作

| 操作 | 说明 |
|---|---|
| 开始面试 | 「提词」tab 启动后显示开始页：环境摘要（场景/题库/LLM/ASR）+ 面试场景选择器（显示可用题/全库启用题数，可跳转「场景」管理）+ 大按钮「开始面试」+ 设备/计费提示；本地模型分阶段异步预热期间按钮显示「正在准备本地模型…」并禁用，预热完成变为「开始面试」。点击后才新建独立会话、开始采集、显示转写/问答/输入栏并连接云端（若开启）。开始页不响应 `Alt+Z`/`Alt+H`，也不申请回环/麦克风；顶部仍可切「题库」「场景」「记录」tab |
| 自动提词 | 回环 ASR 切句 → 疑问句启发式触发 → 检索与问答流水线；自动问题与手动问题共用同一管线 |
| 固定题快捷条 | 面试中提词区顶部显示固定题：默认平铺前 3 道，其余折叠为「更多固定题」滚动面板（可直接点击提问/取消固定）；开始页隐藏 |
| 手动提问 | 底部输入框打字 + 回车；Alt+H 聚焦；也支持点击「相关」候选胶囊直接提问（仅面试中显示，开始页隐藏） |
| 题库 | 顶部「题库」标签：搜索、编辑（含题型与适用公司/轮次/方向）、固定（不限数量，显示在提词区快捷条；支持「仅看固定」筛选）、启用/停用、新增、删除；改动即时落盘 `data/kb.json` / `data/pinned.json` |
| 场景 | 顶部「场景」标签：新增/编辑/删除场景预设、设置公司/轮次/方向、题型范围、停用题目、场景专属题、设为当前；面试进行中场景锁定为只读 |
| 记录 | 顶部「记录」标签：按开始时间倒序列出已结束且有内容的场次（时间/转写与问答条数/时长/首题预览）；点击进入详情查看完整转写与问答；支持导出 Markdown、导出 JSON（系统另存为）与删除（二次确认后移入系统回收站）；进行中场次不列出且禁止查看/删除 |
| 热键 | `Alt+Q` 打开/关闭浮窗（应急隐藏）· `Alt+H` 聚焦输入框（仅面试中）· `Alt+Z` 暂停/继续收音（仅面试中；开始页不响应） |
| 透明度按钮 ◐ | 启动/准备页默认 不透明 1.0；开始面试后自动切换为 标准 0.68；结束面试回到不透明；点击在 标准 0.68 ↔ 不透明 1.0 之间切换（不持久化） |
| 暂停按钮 ▶/⏸ | 等价 Alt+Z（仅面试中显示；暂停期间仍停留面试界面、丢弃音频块、不识别、关闭云端任务；恢复时才重建云端任务） |
| 结束面试 | 标题栏「结束面试」（仅面试中显示）；有转写/问答时二次确认。点击后停止采集与收音、发送 `finish-task` 并断开云端、写入 `endedAt`、清空当前显示和上下文并回到开始页 |
| 隐藏按钮 ✕ | 隐藏浮窗（用 Alt+Q 呼出；进程继续运行） |
| 退出按钮 ⏻ | 退出程序；单实例锁：重复双击 start.vbs / start.bat 只会唤起现有窗口 |

---

## 双路采集与识别增强

- **系统回环**：`getDisplayMedia({ video: true, audio: { echoCancellation:false, noiseSuppression:false, autoGainControl:false } })` → 16k 单声道 → 流式 ASR。回环只包含系统播放的声音（会议远端）；请使用扬声器或耳机并确认系统默认输出设备。回环仅录 **Windows 默认输出设备**，若会议软件单独指定了其他扬声器可能无声，请保持两者一致。监听 `devicechange`、轨道 `ended/muted` 及每 3 秒轮询 `ended`，会自动重新申请回环并记录 `[capture] audio devicechange`、`loopback track ended/muted`、`capture started (重连:…)`；重连成功后恢复收音中状态。
- **麦克风**：`getUserMedia({ audio: { echoCancellation:true, noiseSuppression:true, autoGainControl:true } })` → 16k 单声道 → 独立流式 ASR 实例 → 终句同样走 SenseVoice 二次解码 → 转写标「我：」，写入会话与对话上下文，**不参与提问触发**。`config/local.json` 设 `capture.mic:false` 可关闭。
- **音频只在内存**：两块音频均不写入磁盘；会话记录只含文本。默认完全本地识别；开启云端 ASR 后仅回环面试官音频发送至所配置的云服务，麦克风音频不上传。
- **叠字去重**：折叠流式模型常见的重复字词（「请请你」「介绍介绍」「消费消费」），保留「说说/讲讲/谢谢」等正常叠词。
- **同音纠错**：`data/asr-fixes.json` 在字幕、终句与问答文本上做顺序替换（长词在前；可按自己的术语持续补充）。
- **终句二次解码（SenseVoice）**：静音切句后，仅在流式已识别出文本时用 SenseVoice 离线重识别当前句作为最终文本（**回环与麦克风两路均启用**；带标点，对沙哑/鼻音/快语速更稳）；解码前做峰值归一。流式为空、RMS 低于 `asr.minFinalRms`（默认 0.0025）或仅单字无实义噪声的终句会被丢弃，避免静音/底噪下幻觉出「我。」等。日志 `tmp/main.log` 中可见 `final[sensevoice xxxms]`、`rms=` 与 `stream文本` 对照。
- **说话人区分（可选）**：对整句提声纹 embedding，与已有说话人质心算余弦相似度；≥ `speaker.threshold`（默认 0.55）归为同一人，否则新建说话人（A/B/C…，上限 `speaker.maxSpeakers` 默认 6）；短于 `speaker.minSeconds`（0.8s）或几乎静音的片段不参与聚类；字幕和会话显示「说话人A/B」。
- **疑问句触发**：基于疑问词/引导语/口语碎片启发式判定（覆盖显式问号、还是说、聊一下等口语句式，并过滤陈述句/语气词）；手动输入永远可用作兜底。

### 云端流式 ASR（可选）

默认 `asr.cloud.enabled=false`，完全本地运行。开启后采用**方案 A：云端流式为主 + 本地热备自动兜底**：

- **服务与鉴权**：阿里云百炼 DashScope 实时语音识别 WebSocket，默认模型 `fun-asr-realtime`（可改 `paraformer-realtime-v2`；领域上下文仅 `fun-asr-realtime` 支持）。`apiKey` 可填 `config/local.json` 或用环境变量 `DASHSCOPE_API_KEY`；`baseUrl` 可填完整 `wss://` 地址（如 `wss://<WorkspaceId>.<region>.maas.aliyuncs.com/api-ws/v1/inference`），或只填 `workspaceId` + `region`，留空使用默认公共端点。
- **领域上下文**：可选创建 `data/asr-cloud-context.txt`（单行、中文逗号分隔、总长 ≤400 字，放产品名/系统名/技术缩写；请勿写个人隐私），连接任务时作为 `input.context` 发送；也可用 `vocabularyId` 指定预编译热词表。
- **切换与兜底**：云端正常时用云端 partial/final；本地流式 + SenseVoice 持续并行处理同一路回环音频作为热备。本地终句先暂存（`localFallbackDelayMs` 默认 2500ms；云端近期仍有 partial/final 活动时在 `cloudActivityGraceMs` 默认 2500ms 内等待，最长 12s），云端终句到达立即丢弃本地暂存，并在 `localFinalCooldownMs`（默认 1800ms）内忽略本地终句避免重复；云端断线/超时/任务失败/长时间无终句时用本地终句兜底并触发问答。重连按 1/2/4/…/30s 指数退避，401/403 鉴权失败停止自动重连。
- **开始页与暂停/结束**：应用打开停在开始页（待开始），不采集音频、不建立云端任务；点击「开始面试」后才创建新会话、开始采集并连接云端。面试中暂停（`Alt+Z`/⏸）会发送 `finish-task` 并关闭连接，暂停期间不发送音频、不产生云端费用，仍停留面试界面；点击「结束面试」会停止采集/断开云端、清空界面和上下文并回到开始页。`CP_FEED_WAV` 联调模式会自动跳过开始页保持运行。
- **上传与计费**：不做本地 VAD 上传前过滤；面试中回环音频（含静音段）以 100ms PCM 帧连续上传（`heartbeat=true` 保持长静音连接），本地模型并行热备。云端按输入音频秒数计费（输出不计费）；实测句前与句间静音会计入后续句子的计费时长，因此建议面试前再点「开始面试」、结束后及时点「结束面试」；具体单价、免费额度与账单以服务商控制台为准。
- **数据边界**：仅回环面试官音频进入云端（内存 PCM，16k 单声道）；麦克风音频不上传；两路音频均不落盘；不启用服务商的数据合规检测参数。云端是否留存/用于训练取决于所选账号与协议条款，请按要求选择不留存/不训练，或保持云端 ASR 关闭。
- **状态与日志**：状态栏显示 `ASR 云端` / `ASR 本地兜底` / `ASR 本地`；`tmp/main.log` 中 `[asr:cloud]` / `[asr:engine]` 记录连接、切换、重连与兜底过程（不打印 API Key）。
- **本地模拟联调**：可用环境变量 `CP_CLOUD_ASR_ENABLED=1`、`CP_CLOUD_ASR_BASE_URL=ws://127.0.0.1:<port>/api-ws/v1/inference`、`CP_CLOUD_ASR_MODEL=fun-asr-realtime` 指向本地 mock WebSocket，验证协议、兜底与重连（不影响正常配置）。

---

## 配置说明

`config/local.json` 可覆盖 `src/main/config.js` 的默认值（只写需要覆盖的字段即可）：

| 配置项 | 默认值 | 说明 |
|---|---|---|
| `llm.baseUrl` | `https://api.deepseek.com` | OpenAI 兼容服务地址；可写根域名或 `/v1` 层级；若已以 `/chat/completions` 结尾则直接使用 |
| `llm.apiKey` | `""` | 大模型 API Key；留空时读取环境变量 `DEEPSEEK_API_KEY` |
| `llm.model` | `deepseek-flash` | 模型名（`deepseek-chat` 旧别名官方已公告弃用，新配置建议使用 `deepseek-flash` 或其它兼容模型） |
| `llm.extraBody` | `{ "thinking": { "type": "disabled" } }` | 附加到 Chat Completions 请求体的参数；DeepSeek 显式模型默认开启思考，关闭以降低首字延迟。切到其它服务商时改为 `{}` 或删除 |
| `llm.temperature` | `0.3` | 生成温度 |
| `llm.maxTokens` | `800` | 生成最大 token |
| `asr.cloud.enabled` | `false` | 是否启用云端流式 ASR；`false` 时完全本地运行 |
| `asr.cloud.provider` | `"dashscope"` | 云服务类型（当前支持 `dashscope`） |
| `asr.cloud.apiKey` | `""` | 云端 ASR API Key；留空时读取环境变量 `DASHSCOPE_API_KEY` |
| `asr.cloud.baseUrl` | `""` | 云端 WebSocket 地址；支持完整 `wss://`、`https://`/主机名，或留空用默认端点；可用 `DASHSCOPE_BASE_URL` / `CP_CLOUD_ASR_BASE_URL` 覆盖 |
| `asr.cloud.workspaceId` / `region` | `""` / `"cn-beijing"` | 未填 `baseUrl` 时用于拼接 `wss://<workspaceId>.<region>.maas.aliyuncs.com/...` |
| `asr.cloud.model` | `"fun-asr-realtime"` | 实时识别模型（可改 `paraformer-realtime-v2`；仅 `fun-asr-realtime` 支持领域上下文） |
| `asr.cloud.contextFile` | `"data/asr-cloud-context.txt"` | 可选领域术语上下文文件（≤400 字；文件不存在则忽略） |
| `asr.cloud.vocabularyId` | `""` | 可选预编译热词列表 ID |
| `asr.cloud.maxSentenceSilenceMs` | `1300` | 云端 VAD 断句静音阈值（ms） |
| `asr.cloud.localFallbackDelayMs` | `2500` | 云端已连接但迟迟没有终句时，本地终句兜底等待时长 |
| `asr.cloud.cloudActivityGraceMs` | `2500` | 云端近期仍有识别活动时推迟本地兜底判定 |
| `asr.cloud.localFinalCooldownMs` | `1800` | 云端终句后短暂忽略本地终句避免重复 |
| `asr.cloud.connectTimeoutMs` / `retryMaxMs` / `wsPingIntervalMs` / `wsPongTimeoutMs` | `8000` / `30000` / `15000` / `45000` | 连接超时、重连退避上限与 WebSocket 心跳参数 |
| `asr.numThreads` | `4` | ASR/声纹推理线程数（CPU） |
| `asr.rule1MinTrailingSilence` | `2.4` | 端点检测：静音多久切句（秒） |
| `asr.rule2MinTrailingSilence` | `1.2` | 端点检测：边说边停的静音阈值 |
| `asr.rule3MinUtteranceLength` | `20` | 端点检测：最长句长阈值 |
| `asr.senseVoice` | `true` | 是否启用 SenseVoice 终句二次解码（回环与麦克风两路；模型不存在时自动跳过） |
| `asr.senseVoiceLanguage` | `"zh"` | SenseVoice 语言 |
| `asr.minFinalRms` | `0.0025` | 终句最低能量（RMS）：低于该值视为静音/底噪并丢弃，防止静音幻觉 |
| `kb.threshold` | `2.0` | BM25 常规命中分数阈值 |
| `kb.minCoverage` | `0.4` | 常规命中的查询覆盖率阈值 |
| `kb.strongThreshold` | `20` | 强匹配分数阈值（容忍口音/错字稀释覆盖率） |
| `kb.strongMinCoverage` | `0.3` | 强匹配覆盖率阈值 |
| `kb.confidentScore` | `30` | BM25 分数达到该值（或题面精确包含）视为高置信直中 |
| `capture.mic` | `true` | 是否同时采集麦克风 |
| `speaker.enabled` | `true` | 是否启用声纹说话人聚类（模型不存在时自动跳过） |
| `speaker.threshold` | `0.55` | 同一说话人余弦相似度阈值 |
| `speaker.minSeconds` | `0.8` | 短于该时长不做声纹判定 |
| `speaker.maxSpeakers` | `6` | 最大说话人数 |
| `context.anchorTtlMs` | `240000` | 话题锚点有效期（毫秒，默认 4 分钟） |
| `hotkeys.toggle` | `"Alt+Q"` | 打开/关闭浮窗 |
| `hotkeys.ask` | `"Alt+H"` | 聚焦输入框 |
| `hotkeys.pause` | `"Alt+Z"` | 暂停/继续收音 |
| `paths.modelDir` | `models/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20` | 流式模型目录 |
| `paths.senseVoiceDir` | `models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17` | SenseVoice 目录 |
| `paths.speakerModel` | `models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx` | 声纹模型文件 |
| `paths.kbFile` / `factsFile` / `docMapFile` / `sessionsDir` | `data/kb.json` / `data/facts.md` / `data/docs-map.json` / `data/sessions` | 数据路径 |

---

## 目录结构

```
interview-copilot/
├─ README.md                 # 本文件
├─ DESIGN.md                 # 架构、边界、红线与数据流
├─ LICENSE                   # MIT
├─ package.json
├─ start.bat                 # Windows 兼容启动脚本（调用 start.vbs）
├─ start.vbs                 # Windows 无黑框静默启动入口（推荐）
├─ config/
│  └─ local.example.json     # 配置模板（local.json 运行时生成，已被忽略）
├─ data/
│  └─ README.md              # 运行时数据说明（个人数据文件不入库；可选的 asr-cloud-context.txt 也被忽略）
├─ templates/                # 虚构示例/模板，npm run init-data 复制到 data/ 与 config/
│  ├─ kb.example.json
│  ├─ scene-profiles.example.json
│  ├─ pinned.example.json
│  ├─ facts.example.md
│  ├─ docs-map.example.json
│  ├─ asr-fixes.example.json
│  └─ profile/{resume,self-intro,projects}.example.md
├─ prompts/                  # 从个人资料生成 facts / docs-map / 四类题库 / 纠错词典的提示词
│  ├─ 01-profile-to-facts.md
│  ├─ 02-docs-map.md
│  ├─ 03-kb-fixed.md
│  ├─ 04-kb-project.md
│  ├─ 05-kb-mix.md
│  ├─ 06-kb-knowledge.md
│  └─ 07-asr-fixes.md
├─ scripts/
│  ├─ init-data.js           # 模板 → 运行时数据（已存在默认跳过，--force 覆盖）
│  ├─ merge-kb.js            # 合并生成题库到 data/kb.json（按 id 更新，保留已有 variants）
│  ├─ add-knowledge.js       # 用 data/kb-knowledge.json 整体替换 knowledge 条目
│  ├─ validate-kb.js         # 题库校验
│  └─ clean-kb-notes.js      # 清理答案里的内部备注与问答脚手架
├─ src/
│  ├─ main/                  # 主进程（main/config/kb/scenes/pinned/qa/asr/asr-cloud/asr-text/question-detect/speaker/sessions/llm/prompts）
│  ├─ preload/preload.js
│  └─ renderer/              # overlay.html/css/js + capture.js
├─ spikes/                   # 开发尖峰脚本（回环采集/流式 ASR 自检，可选）
└─ models/                   # 自行下载的模型（忽略）
```

---

## 联调、自检与故障排查

### 无麦克风/无会议联调

用本机 TTS 产生的 16k 单声道 WAV 模拟「会议远端声音」，走完整链路：

```powershell
$env:CP_FEED_WAV = "tmp\test-speech.wav"
$env:CP_AUTO_QUIT_MS = "24000"
.\node_modules\electron\dist\electron.exe .
```

日志写入 `tmp/main.log`，可观察 ASR 终句、SenseVoice 耗时、说话人标签、QA 路由与耗时。`spikes/asr-streaming-test.js` 可单独验证流式模型。`CP_FEED_WAV` 会喂入 WAV 并自动跳过开始页；云端联调可用 `CP_CLOUD_ASR_ENABLED=1` + `CP_CLOUD_ASR_BASE_URL` 指向本地 mock WebSocket（测试脚本可用 `CP_AUTO_QUIT_MS` 自动退出）。

### 常见问题

| 现象 | 排查 |
|---|---|
| 启动后停在开始页、没有字幕/没有反应 | 启动默认停在「面试准备」开始页（灰色状态点）；本地模型异步预热期间按钮显示「正在准备本地模型…」并禁用，预热完成后点击「开始面试」；开始页不响应 `Alt+Z` |
| 云端 ASR 未生效、一直显示本地兜底 | 检查 `asr.cloud.enabled=true`、`apiKey`/`DASHSCOPE_API_KEY`、`baseUrl`/`workspaceId` 是否与百炼控制台一致；看 `[asr:cloud]` 日志（401/403 会停止自动重连）；网络异常时自动回退本地属预期行为 |
| 云端 ASR 耗时/用量偏高 | 面试中回环音频含静音会持续上传并按时长计费；面试前再点「开始面试」，结束后及时点「结束面试」或暂停/退出；详询服务商计费规则与免费额度 |
| 记录 tab 没有某场记录 | 当前进行中的场次不列出，结束后自动出现；0 转写且 0 问答的空目录隐藏；损坏/非会话文件忽略 |
| 记录导出/删除失败 | 导出使用系统另存为对话框；删除使用系统回收站，失败时会弹出错误提示，不会静默永久删除 |
| 启动白屏/报错找不到模型 | 确认 `models/` 下路径与必需文件齐全；查看 `tmp/main.log`；目录名需与 `config.js` 默认一致 |
| 抓音失败（`capture failed`） | 确认系统有默认播放设备且正在播放声音；Windows 音频权限；某些虚拟机/远程桌面无回环设备 |
| 回环无声/多题未自动提问 | 确认会议软件（Teams 等）的扬声器与 **Windows 默认输出设备一致**；查看 `tmp/main.log` 是否有 `[capture] audio devicechange`、`loopback track ended/muted`、`capture started (重连:…)`（会自动重连）；确认 `tmp/main.log` 中面试官回环是否有 `[asr] final`（麦克风转写不触发提问）；必要时用手动输入兜底 |
| 热键无效 | 被其他软件占用时换 `config/local.json` 的 `hotkeys`；确认没有残留旧进程占用单实例（退出按钮 ⏻ 退出） |
| 没有自动提问/漏触发 | 语音转写有误或句式不在启发式规则内，用底部输入框手动提问兜底 |
| 始终未命中题库 | 确认 `data/kb.json` 已有数据并启用；用底部输入框输入题面确认 BM25 命中；新问法可手动补 `variants` |
| AI 一直失败 | 检查 `config/local.json` 的 `apiKey`/`baseUrl`/`model`；网络与余额；`tmp/main.log` 中 LLM 错误码 |
| 麦克风未被采集 | 检查系统麦克风权限、是否被占用；`config/local.json` 的 `capture.mic` 是否为 true |
| 说话人总是 A/B 混杂或重复 | 调整 `speaker.threshold`（0.5~0.65）；`speaker.enabled:false` 可关闭 |
| 识别同音错字多 | 往 `data/asr-fixes.json` 加词对；确认 SenseVoice 模型已下载且 `asr.senseVoice` 为 true |
| 题库校验报错 | 按 `node scripts/validate-kb.js` 的 ERRORS 修复字段/数字/类型；`knowledge` 类 `answer` 必须为空且要有 `boundary` |
| 合并后变体丢失 | 使用 `scripts/merge-kb.js` 合并会自动保留已有 `variants`；不要手工整文件覆盖正在使用的 `kb.json` |

---

## 隐私边界与已知限制

**默认不离开本机**：两路音频（仅内存）、模型、会话记录、个人资料底稿、`config/local.json`。关闭云端 ASR（默认）时，两路音频都不会上传。

**开启云端 ASR 后**：仅回环面试官音频（内存 PCM）实时发送至你配置的实时语音服务；麦克风音频始终不上传；两路音频均不落盘。云端服务是否留存或用于训练取决于所选账号与协议条款，请选择不留存/不训练或保持云端 ASR 关闭。

**会发往你配置的 LLM 服务**：问题文本、`data/facts.md`、命中题库的答案或 knowledge 提纲、文档地图摘要、最近对话文本，以及请求头中的 API Key。

**请注意**：

- 不要把手机号、邮箱、身份证号、客户机密、内部代码路径等不希望外发的内容写进 `facts.md`、题库答案、`docs-map.json` 的 summary 或 `asr-cloud-context.txt`；
- 若希望完全本地推理，可将 `llm.baseUrl` 指向本机 OpenAI 兼容服务（如本地部署的模型），但生成质量与延迟取决于本地模型能力；保持 `asr.cloud.enabled=false` 可让音频完全本地处理；
- 内容保护（`WDA_EXCLUDEFROMCAPTURE`）与回环采集受 Windows 版本、驱动与会议软件共享方式影响，属尽力而为；请务必先用 Alt+Q 演练应急隐藏；
- 回环只录 Windows 默认输出设备；若会议软件单独指定其他扬声器或中途切换设备，回环可能无声（已加设备变更/轨道中断自动重连与日志，仍需保证默认设备一致）；
- 本地流式小模型对专业术语、口音、沙哑嗓音有误差；已做叠字去重、同音纠错、双路 SenseVoice 二次解码与静音门控，但关键问题仍建议用手动输入核对；
- 云端 ASR 依赖网络与账号配额；断网/鉴权失败/限额时会自动回退本地，准确率回到本地模型水平；云端服务可用性、计费与数据留存受服务商条款约束；
- 启动停在开始页，需要点击「开始面试」才开始采集与识别；面试中可暂停，结束后请点「结束面试」或退出，避免云端连接期间持续上传静音产生费用；
- 记录 tab 的导出文件写到你自己选择的本地路径，删除为二次确认后移入系统回收站；请自行管理这些本地文件；
- 自动提问是启发式，可能误触发/漏触发；
- 声纹只给匿名标签，不支持重叠说话，音色相近可能合并；
- LLM 生成内容需使用者自行判断与把关；事实诚实依赖你自己维护的 `facts.md` 与题库准确性。

---

## 参考与许可证

- 本项目采用 [MIT License](./LICENSE)。
- 感谢开源社区在面试提词/实时转写方向的探索，设计参考见 [DESIGN.md](./DESIGN.md) 第 9 节；未复制 GPL 项目代码。
- 依赖与模型：`electron`（MIT）、`sherpa-onnx-node`（Apache-2.0 及其依赖许可证）、`ws`（MIT）、zipformer/SenseVoice/Campplus 模型（各自发布方许可）；模型文件请从官方渠道下载并遵守其许可；可选云端 ASR 使用第三方实时语音服务，需遵守其服务条款与计费规则。
