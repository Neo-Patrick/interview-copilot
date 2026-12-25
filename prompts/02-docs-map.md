# 02 · 生成文档地图（`data/docs-map.json`）

## 用途

应用在做「语境补全 + 话题锚点 + 题库预分析」时，会把 `docs-map.json` 中的每个锚点压缩成一行 `id | title | summary` 发给大模型（总长约 1.5KB）。模型据此判断面试官当前在问简历、自我介绍、哪个项目或哪个知识专题，从而把「这个」「那它呢」这类省略追问补全，并定位话题锚点。

## 使用方法

1. 先完成 `data/facts.md`，并准备好 `data/profile/` 下的资料。
2. 复制下方提示词，连同资料发给大模型，要求输出 JSON。
3. 保存为 `data/docs-map.json`，确认 JSON 能解析、每个 `id` 唯一、`file` 指向真实存在的本地文件。
4. 锚点数量建议 8~20 个：少了定位不细，多了会拖慢预分析并稀释注意力。每个 `summary` 控制在约 60~180 字，覆盖该块的关键词、项目名、技术点、关键数字与诚实边界。

## 提示词（复制以下全文）

```text
你是面试提词工具的「文档地图」生成器。请根据我提供的个人资料，生成一份用于话题定位与追问补全的紧凑索引（docs-map.json）。

【输入资料】
<在此粘贴 resume.md、self-intro.md、projects.md、facts.md 的内容或摘要>

【设计规则】
1. 输出 JSON，结构为：
{
  "version": 1,
  "updatedAt": "YYYY-MM-DD",
  "comment": "文档地图：每个锚点 = id | title | summary，完整内容见 file",
  "docs": [
    { "id": "resume", "kind": "resume", "title": "主简历", "file": "data/profile/resume.md", "summary": "..." }
  ]
}
2. 锚点 id 使用小写英文/数字/短横线，稳定、简短、可读（如 resume、self-intro、proj-order、proj-pay、mq-basics）。
3. 锚点建议包含：
   - 简历总览（kind: resume）
   - 自我介绍（kind: self-intro）
   - 每个代表项目各一个锚点（kind: project），summary 必须包含项目名、关键技术词、核心结果数字与个人职责边界
   - 3~8 个常被追问的知识/八股专题（kind: topic），如消息队列、缓存、数据库、并发、框架等；只列资料里真实出现过的主题
4. 每个 summary 用一段中文写：
   - 这块的主要经历/观点与关键词（尽量用面试官可能说出的口语词）
   - 已知的关键数字及其口径（不要编造输入里没有的数字）
   - 诚实边界（只了解概念、无实战等）
   控制在 60~180 字，不要换行。
5. file 只能填写 data/profile/ 下真实存在的相对路径；无法对应到具体文件时统一指向 data/profile/projects.md。
6. 只输出 JSON，不要任何解释或代码块标记；确保能被 JSON.parse 直接解析。
```
