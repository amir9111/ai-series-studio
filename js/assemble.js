// Episode assembly inside the browser with ffmpeg.wasm (self-hosted in /vendor).
// Every shot is normalised to the same resolution / frame rate / audio format,
// optionally gets its generated voice line, then all shots are joined losslessly.
import { FFmpeg } from '../vendor/ffmpeg/index.js';
import { toBlobURL } from '../vendor/util/index.js';

let ff = null, logBuf = [];
async function getFF(onLog) {
  if (ff) return ff;
  const f = new FFmpeg();
  f.on('log', ({ message }) => { logBuf.push(message); if (logBuf.length > 400) logBuf.shift(); onLog && onLog(message); });
  // The 31 MB core comes from the npm CDN once and is then cached by the browser.
  const CORE = 'https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm';
  await f.load({
    coreURL: await toBlobURL(`${CORE}/ffmpeg-core.js`, 'text/javascript'),
    wasmURL: await toBlobURL(`${CORE}/ffmpeg-core.wasm`, 'application/wasm')
  });
  ff = f;
  return f;
}

async function probe(f, name) {
  logBuf = [];
  await f.exec(['-hide_banner', '-i', name]).catch(() => {});
  const txt = logBuf.join('\n');
  const m = txt.match(/Duration:\s*(\d+):(\d+):(\d+\.?\d*)/);
  const dur = m ? (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]) : 0;
  return { dur, audio: /Stream #.*Audio:/.test(txt) };
}

const srtTime = t => {
  const ms = Math.max(0, Math.round(t * 1000));
  const h = Math.floor(ms / 3600000), m = Math.floor(ms % 3600000 / 60000), s = Math.floor(ms % 60000 / 1000), r = ms % 1000;
  const p = (n, l = 2) => String(n).padStart(l, '0');
  return `${p(h)}:${p(m)}:${p(s)},${p(r, 3)}`;
};

/**
 * items: [{clip:Blob, voice?:Blob, audio:'auto'|'original'|'voice'|'mix', line?, speakerName?}]
 * opts: {w,h,fps,crf,preset,fade,onStep(i,n,label),onLog}
 */
export async function assemble(items, opts) {
  const f = await getFF(opts.onLog);
  const { w, h, fps } = opts;
  const segs = [];
  const cues = [];
  let t = 0;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    opts.onStep && opts.onStep(i, items.length, `שוט ${i + 1} מתוך ${items.length}`);
    const vin = `in${i}.mp4`, ain = `v${i}.wav`, out = `seg${i}.mp4`;
    await f.writeFile(vin, new Uint8Array(await it.clip.arrayBuffer()));
    const info = await probe(f, vin);
    const hasVoice = !!it.voice;
    if (hasVoice) await f.writeFile(ain, new Uint8Array(await it.voice.arrayBuffer()));
    let mode = it.audio || 'auto';
    if (mode === 'auto') mode = hasVoice ? (info.audio ? 'mix' : 'voice') : 'original';
    if ((mode === 'voice' || mode === 'mix') && !hasVoice) mode = 'original';
    if ((mode === 'original' || mode === 'mix') && !info.audio) mode = hasVoice ? 'voice' : 'silent';

    const dur = info.dur || 5;
    const fades = [];
    if (opts.fade && i === 0) fades.push('fade=t=in:st=0:d=0.8');
    if (opts.fade && i === items.length - 1) fades.push(`fade=t=out:st=${Math.max(0, dur - 1).toFixed(2)}:d=1`);
    const vf = [`scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos`, `crop=${w}:${h}`, 'setsar=1', `fps=${fps}`, ...fades, 'format=yuv420p'].join(',');

    const args = ['-hide_banner', '-y', '-i', vin];
    if (hasVoice) args.push('-i', ain);
    args.push('-f', 'lavfi', '-t', dur.toFixed(3), '-i', 'anullsrc=r=48000:cl=stereo');
    const silIdx = hasVoice ? 2 : 1;
    const A = '[a]';
    let af;
    const norm = 'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo';
    if (mode === 'original') af = `[0:a]${norm}[a0];[a0][${silIdx}:a]amix=inputs=2:duration=longest:normalize=0${A}`;
    else if (mode === 'voice') af = `[1:a]${norm},adelay=250|250[a1];[a1][${silIdx}:a]amix=inputs=2:duration=longest:normalize=0${A}`;
    else if (mode === 'mix') af = `[0:a]${norm},volume=0.35[a0];[1:a]${norm},adelay=250|250[a1];[a0][a1][${silIdx}:a]amix=inputs=3:duration=longest:normalize=0${A}`;
    else af = `[${silIdx}:a]${norm}${A}`;
    args.push('-filter_complex', `[0:v]${vf}[v];${af}`, '-map', '[v]', '-map', '[a]',
      '-t', dur.toFixed(3), '-c:v', 'libx264', '-preset', opts.preset || 'veryfast', '-crf', String(opts.crf ?? 18),
      '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', out);
    const code = await f.exec(args);
    if (code !== 0) throw new Error(`שוט ${i + 1}: העיבוד נכשל. ${logBuf.slice(-4).join(' ')}`);
    await f.deleteFile(vin).catch(() => {});
    if (hasVoice) await f.deleteFile(ain).catch(() => {});
    segs.push(out);
    if (it.line) cues.push({ a: t + (hasVoice ? 0.25 : 0.3), b: t + dur - 0.1, text: it.line });
    t += dur;
  }
  opts.onStep && opts.onStep(items.length, items.length, 'מחבר את כל השוטים לפרק אחד');
  await f.writeFile('list.txt', new TextEncoder().encode(segs.map(s => `file '${s}'`).join('\n')));
  const code = await f.exec(['-hide_banner', '-y', '-f', 'concat', '-safe', '0', '-i', 'list.txt', '-c', 'copy', '-movflags', '+faststart', 'episode.mp4']);
  if (code !== 0) throw new Error('החיבור הסופי נכשל');
  const data = await f.readFile('episode.mp4');
  for (const s of segs) await f.deleteFile(s).catch(() => {});
  await f.deleteFile('list.txt').catch(() => {});
  await f.deleteFile('episode.mp4').catch(() => {});
  const srt = cues.map((c, i) => `${i + 1}\n${srtTime(c.a)} --> ${srtTime(c.b)}\n${c.text}\n`).join('\n');
  return { video: new Blob([data.buffer], { type: 'video/mp4' }), srt: new Blob([srt], { type: 'text/plain' }), duration: t };
}
