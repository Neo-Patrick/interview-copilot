// Spike 1 + 3: Electron loopback audio capture + content protection verification
const { app, BrowserWindow, session, desktopCapturer, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');

const root = path.resolve(__dirname, '..', '..');
const outWav = path.join(root, 'tmp', 'loopback-capture.wav');

function float32ToWav(buf, sampleRate = 16000) {
  // buf: Buffer/Float32Array view of little-endian float32
  const f32 = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  const n = f32.length;
  const wav = Buffer.alloc(44 + n * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVE', 8);
  wav.write('fmt ', 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22); wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
  let peak = 0, sumSq = 0;
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, f32[i]));
    if (Math.abs(s) > peak) peak = Math.abs(s);
    sumSq += s * s;
    wav.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  const rms = Math.sqrt(sumSq / Math.max(1, n));
  fs.writeFileSync(outWav, wav);
  return { n, peak, rms, dur: n / sampleRate };
}

function checkAffinity(hwnd) {
  const ps = [
    'Add-Type @"',
    'using System; using System.Runtime.InteropServices;',
    'public class WinApi { [DllImport("user32.dll")] public static extern uint GetWindowDisplayAffinity(IntPtr hWnd, out uint pdwAffinity); }',
    '"@',
    '$a=0; $r=[WinApi]::GetWindowDisplayAffinity([IntPtr]' + hwnd + ', [ref]$a);',
    'Write-Output ("ret=$r affinity=0x{0:X}" -f $a)',
  ].join('\n');
  execFile('powershell.exe', ['-NoProfile', '-Command', ps], (e, so, se) => {
    console.log('[SPIKE3] GetWindowDisplayAffinity:', (so || '').trim(), (se || '').trim(), e ? ('err=' + e.message) : '');
  });
}

app.whenReady().then(() => {
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      console.log('[SPIKE1] screens:', sources.length, sources[0] ? sources[0].name : '');
      callback({ video: sources[0], audio: 'loopback' });
    } catch (err) {
      console.log('[SPIKE1] handler error', err);
    }
  });

  const win = new BrowserWindow({
    width: 360, height: 200, show: true, alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  win.setContentProtection(true);
  const hwndBuf = win.getNativeWindowHandle();
  const hwnd = hwndBuf.length >= 8 ? hwndBuf.readBigUInt64LE(0).toString() : String(hwndBuf.readUInt32LE(0));
  console.log('[SPIKE3] hwnd:', hwnd);
  setTimeout(() => checkAffinity(hwnd), 1500);

  ipcMain.on('log', (_e, msg) => console.log(msg));
  ipcMain.on('audio-done', (_e, f32) => {
    try {
      const info = float32ToWav(f32, 16000);
      console.log('[SPIKE1] captured samples:', info.n, 'dur(s):', info.dur.toFixed(2), 'peak:', info.peak.toFixed(4), 'rms:', info.rms.toFixed(5), '-> saved', outWav);
      console.log('[SPIKE1] RESULT:', info.rms > 0.001 ? 'GOT AUDIO' : 'SILENT');
    } catch (err) { console.log('[SPIKE1] save error', err); }
    setTimeout(() => app.quit(), 1500);
  });

  win.loadFile(path.join(__dirname, 'index.html'));
  setTimeout(() => { console.log('[SPIKE1] TIMEOUT - quitting'); app.quit(); }, 30000);
});
