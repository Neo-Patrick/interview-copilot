# data/ 目录说明

本目录存放应用运行时的本地数据。真实数据与配置默认被 `.gitignore` 忽略，不会提交到公开仓库。

| 路径 | 说明 | 初始来源 |
|---|---|---|
| `kb.json` | 题库（version 2，四类题型；可选 `scope` 适用公司/轮次/方向） | `templates/kb.example.json`（虚构示例，请替换） |
| `scene-profiles.json` | 场景预设（公司/轮次/方向、题型范围、停用题目、场景专属题）与当前选择；在应用「场景」tab 管理 | `templates/scene-profiles.example.json` |
| `pinned.json` | 固定题 id 列表（不限数量）；在应用「题库」tab 点击「固定」维护并支持「仅看固定」筛选；面试提词区顶部默认显示前 3 道，其余折叠在「更多固定题」面板 | `templates/pinned.example.json` |
| `facts.md` | 去敏事实摘要，是 AI 兜底生成答案的唯一事实依据 | `templates/facts.example.md` |
| `docs-map.json` | 文档地图：供大模型做语境补全/话题定位的紧凑锚点 | `templates/docs-map.example.json` |
| `profile/resume.md` · `self-intro.md` · `projects.md` | 个人简历、自我介绍、项目事实底稿（本地材料） | `templates/profile/*.example.md` |
| `asr-fixes.json` | ASR 同音/近音纠错词典（可选） | `templates/asr-fixes.example.json` |
| `asr-cloud-context.txt` | 可选：开启云端 ASR 时发送的领域术语上下文（单行、≤400 字，含产品名/系统名/技术缩写；不要写入个人隐私） | 按需手工创建（已被 `.gitignore` 忽略） |
| `sessions/<时间>/session.json` · `transcript.md` | 每场面试（点击开始→结束）的转写与问答记录（只含文本，不含音频；含 `startedAt/endedAt`）；可在应用「记录」tab 浏览/导出/删除 | 运行时自动生成 |

初始化示例数据（已存在的文件默认跳过）：

```bash
npm run init-data
```

从零生成自己的数据、替换示例，请按根目录 `README.md` 的「个性化数据生成方法」执行；生成提示词在 `prompts/` 目录。
