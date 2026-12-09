// Direct browser → Kaggle API (CORS is allowed for this site). The token stays on this device.
const API = 'https://api.kaggle.com/v1/';

async function call(token, service, method, body) {
  let r, last;
  // Mobile networks drop requests now and then: retry network failures before giving up.
  for (let i = 0; i < 4; i++) {
    try {
      r = await fetch(`${API}${service}/${method}`, {
        method: 'POST', mode: 'cors', credentials: 'omit', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token.trim()}` },
        body: JSON.stringify(body || {})
      });
      break;
    } catch (e) { last = e; await new Promise(ok => setTimeout(ok, 1500 * (i + 1))); }
  }
  if (!r) throw new Error('אין חיבור לשרת של קאגל (' + (last && last.message) + '). בדוק אינטרנט ונסה שוב, או נסה מדפדפן כרום.');
  const txt = await r.text();
  let j = {}; try { j = JSON.parse(txt); } catch (e) {}
  const msg = j.error && (j.error.message || j.error) || j.message;
  if (!r.ok) throw new Error(hebrew(typeof msg === 'string' ? msg : `Kaggle ${r.status}: ${txt.slice(0, 160)}`));
  return j;
}

function hebrew(m) {
  if (/batch GPU session count/i.test(m)) return 'כבר רצות 2 ריצות על כרטיס מסך בחשבון הקאגל (זה המקסימום). מחכים שאחת תסתיים ואז לוחצים שוב.';
  if (/quota|exceeded/i.test(m)) return 'נגמרה מכסת כרטיס המסך השבועית בקאגל (מתחדשת כל שבת). ' + m;
  if (/phone|verif/i.test(m)) return 'צריך לאמת טלפון בחשבון הקאגל (kaggle.com/settings). ' + m;
  if (/unauth|401|403|permission/i.test(m)) return 'קאגל לא קיבל את המפתח – התנתק וחבר מפתח חדש. ' + m;
  return m;
}

export async function whoami(token) {
  const j = await call(token, 'security.OAuthService', 'IntrospectToken', { token });
  if (!j.active || !j.username) throw new Error('המפתח לא תקין או שפג תוקפו');
  return j.username;
}

// Launch (or continue) a season notebook. On continue the previous run's files come along as signed links.
export async function launch(token, user, slug, request, cont) {
  if (cont) {
    // Kaggle cannot mount a notebook's own output, so hand the new run signed links to the old files.
    const { files } = await outputs(token, user, slug);
    request = { ...request, resume: files.filter(f => /^season\//.test(f.fileName) && !/_writer|\.part$/.test(f.fileName)).map(f => ({ fileName: f.fileName, url: f.url })) };
  }
  const tr = await fetch('kaggle/season_template.ipynb', { cache: 'no-cache' });
  if (!tr.ok) throw new Error('לא הצלחתי לטעון את קובץ המנוע מהאתר – רענן את העמוד ונסה שוב');
  const tpl = await tr.json();
  for (const c of tpl.cells) {
    const src = Array.isArray(c.source) ? c.source.join('') : c.source;
    c.source = src.includes('@@REQUEST@@') ? `REQUEST = ${JSON.stringify(request)}` : src;
    if (c.cell_type === 'code') c.outputs = [];
  }
  const j = await call(token, 'kernels.KernelsApiService', 'SaveKernel', {
    slug: `${user}/${slug}`, newTitle: slug, text: JSON.stringify(tpl), language: 'python', kernelType: 'notebook',
    isPrivate: true, enableGpu: true, enableInternet: true, machineShape: 'NvidiaTeslaT4',
    kernelDataSources: [], datasetDataSources: [], competitionDataSources: []
  });
  if (j.error) throw new Error(hebrew(j.error.message || String(j.error)));
  return j;
}

export async function status(token, user, slug) {
  const j = await call(token, 'kernels.KernelsApiService', 'GetKernelSessionStatus', { userName: user, kernelSlug: slug });
  const s = String(j.status || '').toUpperCase();
  const state = /COMPLETE/.test(s) ? 'complete' : /ERROR/.test(s) ? 'error' : /CANCEL/.test(s) ? 'cancel' : /RUNNING/.test(s) ? 'running' : 'queued';
  return { state, raw: j.status, failure: j.failureMessage || '' };
}

export async function outputs(token, user, slug) {
  let files = [], pageToken = '', log = '';
  for (let i = 0; i < 20; i++) {
    const j = await call(token, 'kernels.KernelsApiService', 'ListKernelSessionOutput', { userName: user, kernelSlug: slug, pageSize: 200, pageToken });
    files = files.concat(j.files || []); log = log || j.log || '';
    if (!j.nextPageToken) break; pageToken = j.nextPageToken;
  }
  return { files, log };
}

export async function readJSON(url) {
  const r = await fetch(url); if (!r.ok) throw new Error('read failed');
  return r.json();
}
