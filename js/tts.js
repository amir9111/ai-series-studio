// Free English voices generated inside the browser with Kokoro-82M (Apache-2.0).
// First use downloads the model (~90 MB on CPU, ~330 MB with WebGPU) and caches it.
export const VOICES = [
  ['af_heart', 'Heart – אישה, אמריקאית, חמה (הכי איכותי)'],
  ['af_bella', 'Bella – אישה, אמריקאית, אקספרסיבית'],
  ['af_nicole', 'Nicole – אישה, אמריקאית, לוחשת/רכה'],
  ['af_sarah', 'Sarah – אישה, אמריקאית'],
  ['af_nova', 'Nova – אישה, אמריקאית'],
  ['af_aoede', 'Aoede – אישה, אמריקאית'],
  ['af_kore', 'Kore – אישה, אמריקאית'],
  ['bf_emma', 'Emma – אישה, בריטית'],
  ['bf_isabella', 'Isabella – אישה, בריטית'],
  ['am_fenrir', 'Fenrir – גבר, אמריקאי, עמוק'],
  ['am_michael', 'Michael – גבר, אמריקאי'],
  ['am_puck', 'Puck – גבר, אמריקאי, צעיר'],
  ['am_onyx', 'Onyx – גבר, אמריקאי, נמוך'],
  ['am_echo', 'Echo – גבר, אמריקאי'],
  ['am_eric', 'Eric – גבר, אמריקאי'],
  ['am_liam', 'Liam – גבר, אמריקאי'],
  ['bm_george', 'George – גבר, בריטי, בוגר'],
  ['bm_fable', 'Fable – גבר, בריטי, מספר'],
  ['bm_lewis', 'Lewis – גבר, בריטי'],
  ['bm_daniel', 'Daniel – גבר, בריטי']
];

let ttsP = null;
export function loadTTS(onProgress) {
  if (ttsP) return ttsP;
  ttsP = (async () => {
    const { KokoroTTS } = await import('https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/+esm');
    let gpu = false;
    try { gpu = !!(navigator.gpu && await navigator.gpu.requestAdapter()); } catch (e) {}
    const files = {};
    return KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
      dtype: gpu ? 'fp32' : 'q8',
      device: gpu ? 'webgpu' : 'wasm',
      progress_callback: e => {
        if (e && e.file && e.total) {
          files[e.file] = [e.loaded || 0, e.total];
          let a = 0, b = 0; for (const k in files) { a += files[k][0]; b += files[k][1]; }
          onProgress && onProgress(a / b, `${(a / 1048576).toFixed(0)} / ${(b / 1048576).toFixed(0)} MB`);
        }
      }
    });
  })();
  ttsP.catch(() => { ttsP = null; });
  return ttsP;
}

export async function speak(text, voice = 'af_heart', speed = 1, onProgress) {
  const tts = await loadTTS(onProgress);
  const audio = await tts.generate(text, { voice, speed });
  if (audio.toBlob) return audio.toBlob();
  return new Blob([audio.toWav()], { type: 'audio/wav' });
}
