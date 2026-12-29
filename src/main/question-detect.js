// 面试官问句启发式判定（供 main.js 使用，纯函数便于离线回归测试）
const EXCLUDE = /(我(先|来|简单|大概|这边|也)?(给?你)?(介绍|说|讲|聊聊|聊一聊)(一下|说|讲)?(我们|公司|团队|岗位|业务|这边|这个项目)|我们公司|公司介绍|介绍一下我们|接下来我(介绍|说|讲))/;

const INTERJ = /[嗯啊呃额哦噢哈唉诶]+/g;
const FILLER = /(然后呢|然后|所以呢|那个|这个|就是说|就是|好的|好好|了解|明白|对的|是的|行吧|好吧|呀|吧|呐|呢)/g;

function cleanForDetect(text) {
  return String(text || '')
    .replace(INTERJ, ' ')
    .replace(FILLER, ' ')
    .replace(/\s+/g, '');
}

// 询问动词：单独出现时要求后面有实质内容才算真问题（过滤「我想问一下嗯」这类空话）
const ASK_VERB = /(想问一下|想问下|想问|问一下|问下|问问|请问|问个问题|个问题)/g;

// 强疑问结构（长短句都算）
const STRICT = /(吗|[？?]|为什么|为何|如何|哪个|哪些|哪里|多少|多久|多长时间|多少时间|几秒|几个月|几年|什么时候|几个|几种|是不是|有没有|能不能|可不可以|会不会|要不要|还是说|是[^，。？！]{0,12}还是|什么意思|怎么(办|做|理解|保证|处理|设计|实现|看|样|算|选|用|避免|解决|监控|防止|统计|评估|定|设置|拆分|区分|优化|防)|介绍一下|说说|讲讲|聊一聊|聊一下|聊聊|谈谈|说一下|讲一下)/;

// 短句宽松词表（≤40 字时口语碎片也多为真问题）
const BROAD = /(吗|[？?]|什么|怎么|怎样|为什么|为何|如何|哪个|哪些|哪里|哪一种|多少|多久|多长时间|多少时间|几秒|几个月|几年|什么时候|几个|几种|是不是|有没有|能不能|可不可以|会不会|要不要|还是说|想问|问一下|问下|问问|请问|介绍|说说|讲讲|聊一聊|聊一下|聊聊|谈谈|说一下|讲一下|描述|举例|举个例子|解释|对比|区别|原理|了解|熟悉|用过|遇到过|怎么看|觉得|认为|理解|会吗|对吗|行吗|好不好|是[^，。？！]{0,12}还是)/;

const PUNCT = /[，。？！?!、,.：:\s]/g;

function looksLikeQuestion(raw) {
  const s = cleanForDetect(raw);
  if (s.length < 4) return false;
  if (EXCLUDE.test(s)) return false;
  const isShort = s.length <= 40;
  const re = isShort ? BROAD : STRICT;
  if (!re.test(s)) return false;
  // 去掉询问动词后再看是否还有直接疑问线索；若只剩询问动词，要求主体有 ≥6 字实质内容
  const sNoAsk = s.replace(ASK_VERB, '');
  if (!re.test(sNoAsk)) {
    const rest = sNoAsk.replace(PUNCT, '');
    if (rest.length < 6) return false;
  }
  return true;
}

module.exports = { looksLikeQuestion, cleanForDetect };
