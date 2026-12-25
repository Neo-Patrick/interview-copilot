# 06 · 生成 knowledge 类题库（纯知识题，现场 AI 生成）

## 用途

`knowledge` 类是纯八股/知识点题：应用**不存完整答案**，只存：

- `boundary`：诚实边界（你真实掌握到什么程度：只了解概念 / 有基础 / 无高并发实战等）；
- `outline`：答题要点提纲（定义、原理、方案、对比、与项目的一句衔接）；
- `answer`：固定为空字符串。

命中 knowledge 题后，应用会把 `boundary + outline + facts.md` 发给 LLM，现场生成一份有诚实边界的口语回答，界面徽标显示「知识题 · AI 生成」。

## 使用方法

1. 先完成 project / mix 题库（knowledge 从它们和 facts 中提取知识点）。
2. 复制下方提示词，连同 project/mix JSON 与 `facts.md` 发给大模型。
3. 输出保存为 `data/kb-knowledge.json`，然后执行：
   ```bash
   node scripts/add-knowledge.js
   node scripts/validate-kb.js
   ```
   `add-knowledge.js` 会移除旧的 knowledge 条目，再用该文件整体替换；请确保每次生成的是完整 knowledge 列表。
4. 人工复核每条的 `boundary`：这是防止面试翻车的关键，必须与你的真实水平一致。

## 提示词（复制以下全文）

```text
你是面试知识点题库整理助手。请根据我提供的 project/mix 题库与事实材料，提取出 interview-copilot 的 knowledge 类题库 JSON（纯知识/八股题，不存完整答案）。

【输入材料】
<在此粘贴 project 题库、mix 题库与 facts.md>

【抽取规则】
1. 只抽取 project/mix 题目背后涉及的知识点与常见八股延伸题；不要凭空扩展到我资料里完全没出现过的领域。一般 5~15 题。
2. 每道 knowledge 题只保存：
   - id: `k-<英文主题>-<序号>`
   - type: "knowledge"
   - question: 纯知识点问法（如「消息队列为什么会重复消费？消费端幂等一般怎么做？」）
   - variants: 2~4 个常见口语变体
   - tags: ["八股", "<主题>"]
   - boundary: 我的诚实边界。必须依据我的事实材料判断真实水平：
       * 只在项目里用过基础功能 → 写「仅项目基础使用，无高并发/复杂场景实战」
       * 只了解概念、没落地 → 写「仅概念了解，无实战」
       * 有真实落地 → 如实写落地范围，但不要夸大
   - outline: 答题要点提纲（约 80~200 字，不写成完整口语稿）：
       * 定义/原理；常见方案及对比；优缺点或取舍；最后一句可与我的项目做法衔接
       * 不要编造我资料之外的项目细节或数字
   - answer: ""（必须为空字符串）
   - sourceRef: 关联的 project/mix 题目 id 数组
   - source: "generated:knowledge"
   - enabled: true
3. 不要生成行为题、自我介绍等固定题；不要生成项目细节题（那些属于 project/mix）。
4. 只输出 JSON，不要解释或代码块围栏：

{
  "version": 2,
  "items": [
    {
      "id": "k-demo-1",
      "type": "knowledge",
      "question": "消息队列为什么会重复消费？消费端幂等一般怎么做？",
      "variants": ["MQ 重复消费怎么解决？", "消费幂等有哪几种做法？"],
      "tags": ["八股", "消息队列"],
      "boundary": "仅项目基础使用，无大流量实战。",
      "outline": "重复来源：至少一次投递、生产重试、消费超时/重平衡、失败重试；方案：数据库唯一键/去重表、Redis 去重（SETNX 或先查后写）、状态机校验；结合项目一句：按消息 ID 查 Redis 去重。",
      "answer": "",
      "sourceRef": ["mix-demo-1"],
      "source": "generated:knowledge",
      "enabled": true
    }
  ]
}
```
