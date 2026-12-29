// OpenAI 兼容 Chat Completions 流式客户端（DeepSeek 默认）

function extraBodyOf(llm) {
  const e = llm && llm.extraBody;
  return e && typeof e === 'object' && !Array.isArray(e) ? e : {};
}

async function streamChat({ llm, messages, onDelta, signal }) {
  const base = (llm.baseUrl || 'https://api.deepseek.com').replace(/\/+$/, '');
  const url = base.endsWith('/chat/completions') ? base : base + '/chat/completions';
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${llm.apiKey}`,
    },
    body: JSON.stringify({
      ...extraBodyOf(llm),
      model: llm.model || 'deepseek-flash',
      messages,
      stream: true,
      temperature: llm.temperature ?? 0.3,
      max_tokens: llm.maxTokens ?? 800,
    }),
    signal,
  });
  if (!res.ok) {
    let body = '';
    try { body = (await res.text()).slice(0, 300); } catch {}
    throw new Error(`LLM HTTP ${res.status}: ${body}`);
  }
  if (!res.body) throw new Error('LLM: empty response body');

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buf = '';
  let full = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line || !line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') continue;
      try {
        const j = JSON.parse(payload);
        const delta = j.choices?.[0]?.delta?.content;
        if (delta) {
          full += delta;
          onDelta(delta);
        }
      } catch {
        // 忽略不完整/心跳行
      }
    }
  }
  return full;
}

// 非流式单次调用（用于题库预分析等短 JSON 输出）
async function chatOnce({ llm, messages, signal, maxTokens, temperature }) {
  const base = (llm.baseUrl || 'https://api.deepseek.com').replace(/\/+$/, '');
  const url = base.endsWith('/chat/completions') ? base : base + '/chat/completions';
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${llm.apiKey}`,
    },
    body: JSON.stringify({
      ...extraBodyOf(llm),
      model: llm.model || 'deepseek-flash',
      messages,
      stream: false,
      temperature: temperature ?? 0,
      max_tokens: maxTokens ?? 200,
    }),
    signal,
  });
  if (!res.ok) {
    let body = '';
    try { body = (await res.text()).slice(0, 300); } catch {}
    throw new Error(`LLM HTTP ${res.status}: ${body}`);
  }
  const j = await res.json();
  return j.choices?.[0]?.message?.content || '';
}

module.exports = { streamChat, chatOnce };
