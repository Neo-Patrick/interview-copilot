// 双路采集：系统回环（远端/面试官）+ 麦克风（本人/候选人）→ 16k 单声道 PCM → 3200 样本块
// 说明：音频只在内存用于本地识别，不落盘、不外发
(async function startCapture() {
  const report = (st, detail) => { if (window.updateCaptureStatus) window.updateCaptureStatus(st, detail); };
  let state = null;
  try { state = await window.cp.getState(); } catch {}
  if (state && state.devFeed) { report('live', 'dev-feed'); return; }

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
  }

  // 1) 系统回环（远端声音 = 面试官）
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const audioTracks = stream.getAudioTracks();
    stream.getVideoTracks().forEach((t) => t.stop());
    if (!audioTracks.length) {
      report('error', '无回环音轨');
      window.cp.audioStatus('FAIL: no audio track');
    } else {
      const at = audioTracks[0];
      pump(at, 'loop');
      at.onended = () => report('error', '采集轨道已结束');
      report('live', at.label || 'System audio');
      window.cp.audioStatus('capture started: ' + (at.label || '') + ' rate=16000');
    }
  } catch (e) {
    report('error', (e && e.message) || String(e));
    window.cp.audioStatus('capture failed: ' + ((e && e.message) || e));
  }

  // 2) 麦克风（本人声音，仅本地识别进入对话上下文/转写，不参与提问触发）
  if (!state || state.micEnabled !== false) {
    try {
      const mstream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      const mt = mstream.getAudioTracks()[0];
      if (mt) {
        pump(mt, 'mic');
        window.cp.audioStatus('mic started: ' + (mt.label || ''));
      } else {
        window.cp.audioStatus('mic: no audio track');
      }
    } catch (e) {
      window.cp.audioStatus('mic failed: ' + ((e && e.message) || e));
    }
  }
})();
