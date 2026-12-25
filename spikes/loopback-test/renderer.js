// Renderer: capture system loopback via getDisplayMedia, record 16k mono, play a test wav
const SAMPLE_RATE = 16000;
const RECORD_MS = 16500;
const setS = (t) => { const el = document.getElementById('s'); if (el) el.textContent = t; };

(async () => {
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    const audioTracks = stream.getAudioTracks();
    stream.getVideoTracks().forEach((t) => t.stop());
    if (!audioTracks.length) {
      window.spike.log('[SPIKE1] FAIL: no audio track in getDisplayMedia stream');
      return;
    }
    const at = audioTracks[0];
    window.spike.log('[SPIKE1] audio track label=' + JSON.stringify(at.label) + ' settings=' + JSON.stringify(at.getSettings()));
    setS('capturing: ' + at.label);

    const ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
    await ctx.resume();
    const src = ctx.createMediaStreamSource(new MediaStream([at]));
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    let total = 0;
    const timeline = [];
    let chunkSum = 0, chunkN = 0;
    proc.onaudioprocess = (e) => {
      const d = e.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(d));
      total += d.length;
      for (let i = 0; i < d.length; i++) chunkSum += d[i] * d[i];
      chunkN += d.length;
      // report RMS every ~0.5s of captured audio
      timeline.push(chunkSum / chunkN);
      if (chunkN >= SAMPLE_RATE / 2) {
        window.spike.log('[SPIKE1] t=' + (total / SAMPLE_RATE).toFixed(1) + 's rms=' + Math.sqrt(chunkSum / chunkN).toFixed(5));
        chunkSum = 0; chunkN = 0;
      }
    };
    src.connect(proc);
    proc.connect(ctx.destination);

    // Play test speech through the default output device; loopback should capture it.
    setTimeout(async () => {
      try {
        const a = new Audio('../../tmp/test-speech.wav');
        a.volume = 1;
        await a.play();
        window.spike.log('[SPIKE1] playing test wav, duration=' + (a.duration || 0).toFixed(2) + 's');
        setS('playing test wav...');
      } catch (err) {
        window.spike.log('[SPIKE1] play error ' + (err && err.message || err));
      }
    }, 900);

    setTimeout(() => {
      const merged = new Float32Array(total);
      let off = 0;
      for (const c of chunks) { merged.set(c, off); off += c.length; }
      proc.disconnect(); src.disconnect();
      at.stop();
      window.spike.log('[SPIKE1] record done, samples=' + total);
      window.spike.done(merged);
    }, RECORD_MS);
  } catch (err) {
    window.spike.log('[SPIKE1] ERROR ' + (err && err.stack || err));
  }
})();
