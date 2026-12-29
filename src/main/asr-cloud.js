// 云端流式 ASR 客户端（DashScope 实时语音识别：fun-asr-realtime / paraformer-realtime-v2）
// 仅接收主进程回环音频（内存 PCM），不做落盘；连接/任务失败由调用方切回本地引擎。
const crypto = require('crypto');
const WebSocket = require('ws');

function buildDashScopeUrl(cfg) {
  const raw = String(cfg.baseUrl || '').trim();
  if (raw) {
    if (/^wss?:\/\//i.test(raw)) return raw;
    if (/^https?:\/\//i.test(raw)) {
      try {
        return `wss://${new URL(raw).host}/api-ws/v1/inference`;
      } catch { return raw; }
    }
    return `wss://${raw.replace(/^\/+|\/+$/g, '')}/api-ws/v1/inference`;
  }
  if (cfg.workspaceId) {
    return `wss://${cfg.workspaceId}.${cfg.region || 'cn-beijing'}.maas.aliyuncs.com/api-ws/v1/inference`;
  }
  return 'wss://dashscope.aliyuncs.com/api-ws/v1/inference';
}

function float32ToPcm16(f32) {
  const buf = Buffer.allocUnsafe(f32.length * 2);
  for (let i = 0; i < f32.length; i++) {
    let s = f32[i];
    if (s > 1) s = 1; else if (s < -1) s = -1;
    buf.writeInt16LE(Math.round(s * 32767), i * 2);
  }
  return buf;
}

class CloudAsr {
  constructor(cfg, handlers) {
    this.cfg = cfg || {};
    this.handlers = handlers || {};
    this.ws = null;
    this.state = 'disabled'; // disabled | connecting | ready | local | stopped
    this.detail = '';
    this.stopped = true;
    this.ready = false;
    this.connecting = false;
    this.failures = 0;
    this.authFailed = false;
    this.taskId = null;
    this.connectTimer = null;
    this.retryTimer = null;
    this.pingTimer = null;
    this.lastPongAt = 0;
    this.lastMsgAt = 0;
    this._connFail = null;
    this._contextText = String(this.cfg.contextText || '').trim();
  }

  _log(...args) {
    if (typeof this.handlers.onLog === 'function') {
      try { this.handlers.onLog(...args); } catch {}
    }
  }

  _emit(name, payload) {
    const fn = this.handlers[name];
    if (typeof fn === 'function') {
      try { fn(payload); } catch (e) { this._log('handler error', name, e && e.message || String(e)); }
    }
  }

  _setState(state, detail) {
    const d = detail || '';
    if (this.state === state && this.detail === d) return;
    this.state = state;
    this.detail = d;
    this._emit('onState', { state, detail: d });
  }

  getConfigError() {
    if (!this.cfg.enabled) return 'disabled';
    if (String(this.cfg.provider || 'dashscope') !== 'dashscope') return 'unsupported_provider';
    if (!String(this.cfg.apiKey || '').trim()) return 'no_api_key';
    return null;
  }

  isConfigured() {
    return !this.getConfigError();
  }

  isReady() {
    return this.ready && !this.stopped && this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  start() {
    this._clearTimers();
    this.stopped = false;
    this.authFailed = false;
    const err = this.getConfigError();
    if (err) {
      this.ready = false;
      this._setState(err === 'disabled' ? 'disabled' : 'local', err);
      if (err !== 'disabled') this._log('未启用云端 ASR：' + err);
      return;
    }
    this._connect();
  }

  stop() {
    const hadWs = !!(this.ws && this.ws.readyState === WebSocket.OPEN);
    this.stopped = true;
    this.ready = false;
    this.connecting = false;
    this._clearTimers();
    const ws = this.ws;
    this.ws = null;
    this._connFail = null;
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN && this.taskId) {
          ws.send(JSON.stringify({
            header: { action: 'finish-task', task_id: this.taskId, streaming: 'duplex' },
            payload: { input: {} },
          }));
        }
      } catch {}
      try { ws.close(1000, 'stop'); } catch {}
      try { setTimeout(() => { try { ws.terminate(); } catch {} }, 200).unref(); } catch {}
    }
    this._log('stopped' + (hadWs ? ' (sent finish-task, closing ws)' : ''));
    this._setState('stopped', '');
  }

  push(f32) {
    if (this.stopped || !this.ready || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (!f32 || !f32.length) return;
    try {
      const pcm = float32ToPcm16(f32);
      const chunkBytes = 3200; // 100ms @16k mono PCM16
      for (let off = 0; off < pcm.length; off += chunkBytes) {
        const piece = pcm.subarray(off, Math.min(off + chunkBytes, pcm.length));
        if (this.ws.readyState !== WebSocket.OPEN) break;
        this.ws.send(piece, { binary: true });
      }
    } catch (e) {
      this._log('send audio error', e && e.message || String(e));
    }
  }

  _clearTimers() {
    if (this.connectTimer) { clearTimeout(this.connectTimer); this.connectTimer = null; }
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
  }

  _scheduleRetry() {
    if (this.stopped || this.authFailed || this.retryTimer) return;
    this.failures++;
    const maxMs = Number(this.cfg.retryMaxMs) || 30000;
    const delay = Math.min(maxMs, 1000 * Math.pow(2, Math.min(this.failures - 1, 5)));
    this._log('重连将在 ' + delay + 'ms 后进行（第 ' + this.failures + ' 次失败）');
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this._connect();
    }, delay);
  }

  _connect() {
    if (this.stopped || this.connecting || this.ready) return;
    const err = this.getConfigError();
    if (err) { this._setState(err === 'disabled' ? 'disabled' : 'local', err); return; }
    if (this.authFailed) return;
    const url = buildDashScopeUrl(this.cfg);
    const headers = {
      Authorization: `Bearer ${String(this.cfg.apiKey).trim()}`,
      'user-agent': 'interview-copilot/0.1',
    };
    this.connecting = true;
    this.ready = false;
    this._setState('connecting', '');

    let ws;
    try {
      ws = new WebSocket(url, { headers, handshakeTimeout: Number(this.cfg.connectTimeoutMs) || 8000 });
    } catch (e) {
      this.connecting = false;
      this._log('创建连接失败', e && e.message || String(e));
      this._setState('local', 'connect_error');
      this._scheduleRetry();
      return;
    }
    this.ws = ws;
    this.lastMsgAt = Date.now();
    this.lastPongAt = Date.now();

    let failed = false;
    const fail = (reason, opts) => {
      if (failed) return;
      failed = true;
      this._clearTimers();
      this.connecting = false;
      this.ready = false;
      if (this.ws === ws) this.ws = null;
      try { ws.removeAllListeners(); ws.on('error', () => {}); } catch {}
      try { ws.terminate(); } catch {}
      this._log('连接失败/中断:', reason);
      this._emit('onError', { message: reason, auth: !!(opts && opts.auth) });
      this._setState('local', reason);
      if (opts && opts.auth) {
        this.authFailed = true;
        this._log('鉴权失败，已停止自动重连，请检查 asr.cloud.apiKey / baseUrl');
        return;
      }
      if (!this.stopped) this._scheduleRetry();
    };
    this._connFail = fail;

    this.connectTimer = setTimeout(() => {
      fail('连接/任务启动超时');
    }, Number(this.cfg.connectTimeoutMs) || 8000);

    ws.on('open', () => {
      if (failed || this.stopped) return;
      this._sendRunTask();
    });

    ws.on('unexpected-response', (_req, res) => {
      const code = res && res.statusCode;
      try { res.resume(); } catch {}
      fail('握手失败 HTTP ' + (code || '?'), { auth: code === 401 || code === 403 });
    });

    ws.on('message', (data) => {
      if (failed || this.stopped) return;
      this._onMessage(data, fail);
    });

    ws.on('pong', () => { this.lastPongAt = Date.now(); });

    ws.on('error', (e) => {
      if (failed || this.stopped) return;
      fail('连接错误: ' + ((e && e.message) || String(e)));
    });

    ws.on('close', (code, reasonBuf) => {
      if (failed || this.stopped) return;
      let reason = '';
      try { reason = reasonBuf ? reasonBuf.toString() : ''; } catch {}
      fail('连接关闭 code=' + code + (reason ? ' ' + reason : ''));
    });
  }

  _sendRunTask() {
    this.taskId = crypto.randomBytes(16).toString('hex');
    const model = this.cfg.model || 'fun-asr-realtime';
    const parameters = {
      format: 'pcm',
      sample_rate: 16000,
      heartbeat: true,
    };
    if (Number(this.cfg.maxSentenceSilenceMs) > 0) parameters.max_sentence_silence = Number(this.cfg.maxSentenceSilenceMs);
    if (this.cfg.vocabularyId) parameters.vocabulary_id = String(this.cfg.vocabularyId);
    if (Array.isArray(this.cfg.languageHints) && this.cfg.languageHints.length) {
      parameters.language_hints = this.cfg.languageHints.slice(0, 1);
    }
    const input = {};
    if (this._contextText && /^(fun-asr-realtime|qwen-audio-3)/i.test(model)) {
      input.context = [{
        role: 'user',
        content: [{ type: 'input_text', text: this._contextText.slice(0, 400) }],
      }];
    }
    const msg = {
      header: { action: 'run-task', task_id: this.taskId, streaming: 'duplex' },
      payload: {
        task_group: 'audio',
        task: 'asr',
        function: 'recognition',
        model,
        parameters,
        input,
      },
    };
    try {
      this.ws.send(JSON.stringify(msg));
      this._log('run-task sent model=' + model + ' tasks=' + (input.context ? 'context' : 'none'));
    } catch (e) {
      if (this._connFail) this._connFail('发送 run-task 失败: ' + ((e && e.message) || String(e)));
    }
  }

  _onMessage(data, fail) {
    this.lastMsgAt = Date.now();
    let text;
    try { text = Buffer.isBuffer(data) ? data.toString('utf8') : String(data); } catch { return; }
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    const header = msg && msg.header || {};
    const event = header.event;
    if (event === 'task-started') {
      if (this.connectTimer) { clearTimeout(this.connectTimer); this.connectTimer = null; }
      this.connecting = false;
      this.ready = true;
      this.failures = 0;
      this.lastPongAt = Date.now();
      this._log('task started task_id=' + (this.taskId || '').slice(0, 6) + '…');
      this._setState('ready', '');
      this._startPing();
      this._emit('onReady', { model: this.cfg.model });
      return;
    }
    if (event === 'task-failed') {
      const code = header.error_code || '';
      const emsg = header.error_message || 'unknown';
      if (fail) fail('task failed ' + code + ': ' + emsg, { auth: /auth|401|403|invalid.*key/i.test(code + ' ' + emsg) });
      return;
    }
    if (event === 'task-finished') {
      if (fail) fail('task finished by server');
      return;
    }
    if (event === 'result-generated') {
      const out = msg.payload && msg.payload.output;
      if (!out) return;
      const raw = out.sentence;
      const sentences = Array.isArray(raw) ? raw : (raw ? [raw] : []);
      for (const s of sentences) {
        if (!s || s.heartbeat === true) continue;
        const text = String(s.text || '').trim();
        if (!text) continue;
        if (s.sentence_end === true) {
          this._emit('onFinal', { text, sentenceId: s.sentence_id, endTime: s.end_time });
        } else {
          this._emit('onPartial', { text, sentenceId: s.sentence_id });
        }
      }
    }
  }

  _startPing() {
    const interval = Number(this.cfg.wsPingIntervalMs);
    const ms = Number.isFinite(interval) ? interval : 15000;
    if (ms <= 0) return;
    if (this.pingTimer) clearInterval(this.pingTimer);
    const timeoutMs = Number(this.cfg.wsPongTimeoutMs) || Math.max(30000, ms * 3);
    this.pingTimer = setInterval(() => {
      if (this.stopped || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      if (Date.now() - Math.max(this.lastPongAt, this.lastMsgAt) > timeoutMs) {
        if (this._connFail) this._connFail('WebSocket 心跳超时');
        return;
      }
      try { this.ws.ping(); } catch {}
    }, ms);
    if (this.pingTimer.unref) this.pingTimer.unref();
  }
}

module.exports = { CloudAsr, buildDashScopeUrl, float32ToPcm16 };
