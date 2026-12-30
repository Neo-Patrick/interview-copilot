// 双路采集：系统回环（远端/面试官）+ 麦克风（本人/候选人）→ 16k 单声道 PCM → 3200 样本块
// 说明：采集端只在内存处理、不落盘；是否外发由主进程按云端 ASR 配置决定（仅回环音频可上传，麦克风始终本地）
(function initCaptureController() {
  const report = (st, detail) => { if (window.updateCaptureStatus) window.updateCaptureStatus(st, detail); };
  let state = null;
  let capturing = false;
  let deviceListenerAdded = false;
  let devFeed = false;
  let initialized = false;
  let pendingEvent = null;

  function pump(track, source) {
    const ctx = new AudioContext({ sampleRate: 16000 });
    ctx.resume();
    const src = ctx.createMediaStreamSource(new MediaStream([track]));
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const zero = ctx.createGain();
    zero.gain.value = 0;
    let buf = new Float32Array(3200);
    let fill = 0;
    proc.onaudioprocess = (e) => {
      e.outputBuffer.getChannelData(0).fill(0); // 不回放，避免回环自激
      const d = e.inputBuffer.getChannelData(0);
      let i = 0;
      while (i < d.length) {
        const take = Math.min(3200 - fill, d.length - i);
        buf.set(d.subarray(i, i + take), fill);
        fill += take;
        i += take;
        if (fill === 3200) {
          window.cp.sendAudio(buf, source);
          buf = new Float32Array(3200);
          fill = 0;
        }
      }
    };
    src.connect(proc);
    proc.connect(zero);
    zero.connect(ctx.destination);
    return { ctx, src, proc, zero };
  }

  // 1) 系统回环（远端声音 = 面试官）
  // 说明：Windows 切换默认输出设备/回环轨道 ended 或静音后，Chromium 回环流可能停止出音；
  // 这里监听设备变化与轨道状态，自动重新申请回环并记录日志。
  let loopTrack = null;
  let loopNodes = null;
  let loopRestartTimer = null;
  let loopRestarting = false;
  let loopFailures = 0;
  let pollTimer = null;

  function cleanupLoop() {
    if (loopTrack) {
      try {
        loopTrack.onended = null;
        loopTrack.onmute = null;
        loopTrack.onunmute = null;
        loopTrack.stop();
      } catch {}
      loopTrack = null;
    }
    if (loopNodes) {
      try {
        loopNodes.proc.disconnect();
        loopNodes.src.disconnect();
        loopNodes.zero.disconnect();
        loopNodes.ctx.close();
      } catch {}
      loopNodes = null;
    }
  }

  function scheduleLoopRestart(reason, delayMs) {
    if (!capturing || loopRestartTimer) return;
    const delay = typeof delayMs === 'number' ? delayMs : Math.min(10000, 1000 * Math.pow(2, Math.min(loopFailures, 3)));
    window.cp.audioStatus('loopback restart scheduled in ' + delay + 'ms (' + reason + ')');
    loopRestartTimer = setTimeout(() => {
      loopRestartTimer = null;
      if (capturing) startLoopback('重连:' + reason);
    }, delay);
  }

  async function startLoopback(reason) {
    if (!capturing || loopRestarting) return;
    loopRestarting = true;
    cleanupLoop();
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const audioTracks = stream.getAudioTracks();
      stream.getVideoTracks().forEach((t) => { try { t.stop(); } catch {} });
      if (!audioTracks.length) throw new Error('无回环音轨');
      if (!capturing) {
        audioTracks.forEach((t) => { try { t.stop(); } catch {} });
        return;
      }
      const at = audioTracks[0];
      loopTrack = at;
      loopNodes = pump(at, 'loop');
      at.onended = () => {
        window.cp.audioStatus('loopback track ended');
        if (!capturing) return;
        report('error', '采集轨道已结束，正在重连…');
        scheduleLoopRestart('track ended');
      };
      at.onmute = () => {
        window.cp.audioStatus('loopback track muted');
        if (capturing) scheduleLoopRestart('track muted', 1200);
      };
      at.onunmute = () => {
        window.cp.audioStatus('loopback track unmuted');
        if (capturing) report('live', at.label || 'System audio');
      };
      loopFailures = 0;
      report('live', at.label || 'System audio');
      window.cp.audioStatus('capture started' + (reason ? ' (' + reason + ')' : '') + ': ' + (at.label || '') + ' rate=16000');
    } catch (e) {
      if (!capturing) return;
      report('error', (e && e.message) || String(e));
      window.cp.audioStatus('capture failed' + (reason ? ' (' + reason + ')' : '') + ': ' + ((e && e.message) || e));
      loopFailures++;
      scheduleLoopRestart('failed');
    } finally {
      loopRestarting = false;
    }
  }

  // 2) 麦克风（本人声音，仅本地识别进入对话上下文/转写，不参与提问触发）
  let micStream = null;
  let micTrack = null;
  let micNodes = null;

  function cleanupMic() {
    if (micTrack) { try { micTrack.stop(); } catch {} micTrack = null; }
    if (micStream) { try { micStream.getTracks().forEach((t) => t.stop()); } catch {} micStream = null; }
    if (micNodes) {
      try {
        micNodes.proc.disconnect();
        micNodes.src.disconnect();
        micNodes.zero.disconnect();
        micNodes.ctx.close();
      } catch {}
      micNodes = null;
    }
  }

  async function startMic() {
    if (!capturing) return;
    if (!state || state.micEnabled !== false) {
      try {
        const mstream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        if (!capturing) {
          mstream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
          return;
        }
        micStream = mstream;
        const mt = mstream.getAudioTracks()[0];
        if (mt) {
          micTrack = mt;
          micNodes = pump(mt, 'mic');
          window.cp.audioStatus('mic started: ' + (mt.label || ''));
        } else {
          window.cp.audioStatus('mic: no audio track');
        }
      } catch (e) {
        window.cp.audioStatus('mic failed: ' + ((e && e.message) || e));
      }
    }
  }

  function beginCapture() {
    if (capturing) return;
    capturing = true;
    loopFailures = 0;
    window.cp.audioStatus('capture begin');
    startLoopback('start');
    startMic();
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (!capturing) return;
      if (loopTrack && loopTrack.readyState === 'ended' && !loopRestarting) {
        window.cp.audioStatus('loopback ended detected by poll');
        scheduleLoopRestart('ended-poll');
      }
    }, 3000);
  }

  function stopCapture() {
    if (!capturing) return;
    capturing = false;
    if (loopRestartTimer) { clearTimeout(loopRestartTimer); loopRestartTimer = null; }
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    cleanupLoop();
    cleanupMic();
    window.cp.audioStatus('capture stopped');
  }

  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener && !deviceListenerAdded) {
    deviceListenerAdded = true;
    navigator.mediaDevices.addEventListener('devicechange', () => {
      if (!capturing) return;
      window.cp.audioStatus('audio devicechange');
      scheduleLoopRestart('devicechange', 600);
    });
  }

  function onStateEvent(d) {
    if (!d) return;
    if (!initialized) { pendingEvent = d; return; }
    if (devFeed) return;
    if (d.started) { if (!capturing) beginCapture(); }
    else stopCapture();
  }
  window.cp.on('asr:state', onStateEvent);

  (async function init() {
    try { state = await window.cp.getState(); } catch {}
    initialized = true;
    if (state && state.devFeed) {
      devFeed = true;
      report('live', 'dev-feed');
      return;
    }
    if (state && state.started) beginCapture();
    if (pendingEvent) {
      const d = pendingEvent;
      pendingEvent = null;
      onStateEvent(d);
    }
  })();
})();
