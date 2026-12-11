import * as db from './js/db.js';
import * as P from './js/prompts.js';
import * as AI from './js/ai.js';
import { FREE, CREDITS } from './js/free.js';

const $ = s => document.querySelector(s);
const view = $('#view');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

let proj, settings;
const blankProject = () => ({
  v: 1, id: uid(),
  series: { title: '', genre: '', logline: '', notes: '', look: 'prestige', lookExtra: '', aspect: '16:9', fps: 24, res: 1080 },
  characters: [], locations: [], episodes: []
});
const blankSettings = () => ({ provider: 'gemini', keys: {}, models: {}, credits: {} });

/* ---------- persistence ---------- */
let saveT;
function save() {
  $('#saveState').textContent = 'שומר…';
  clearTimeout(saveT);
  saveT = setTimeout(async () => {
    try { await db.kvSet('project', proj); await db.kvSet('settings', settings); $('#saveState').textContent = 'נשמר במכשיר'; }
    catch (e) { $('#saveState').textContent = 'שגיאת שמירה'; toast('השמירה נכשלה: ' + e.message); }
  }, 350);
  $('#projTitle').textContent = proj.series.title || 'Series Studio';
}
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 2600); }
async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('הועתק ✓'); }
  catch (e) { const ta = document.createElement('textarea'); ta.value = text; document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast('הועתק ✓'); }
}
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}
const seedOf = id => { let h = 2166136261; for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) % 2147483647; };
// Keyframe → high-quality JPEG data URL, longest side ≤ 1600px (Wan works at 480p/720p).
async function imageData(blob) {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.95);
}
const fileSafe = s => (s || 'series').replace(/[^\w֐-׿\- ]+/g, '').trim().replace(/\s+/g, '-') || 'series';

/* ---------- binding helper: data-k="path.to.field" ---------- */
function getPath(o, path) { return path.split('.').reduce((a, k) => a?.[k], o); }
function setPath(o, path, v) { const ks = path.split('.'); const last = ks.pop(); const t = ks.reduce((a, k) => (a[k] ??= {}), o); t[last] = v; }
function bind(root, target, after) {
  root.querySelectorAll('[data-k]').forEach(el => {
    const v = getPath(target, el.dataset.k);
    if (el.type === 'checkbox') el.checked = !!v; else el.value = v ?? '';
    el.addEventListener(el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input', () => {
      let val = el.type === 'checkbox' ? el.checked : el.value;
      if (el.type === 'number') val = Number(val);
      setPath(target, el.dataset.k, val); save(); after && after(el);
    });
  });
}
const opts = (obj, sel) => Object.entries(obj).map(([k, v]) => `<option value="${esc(k)}"${k === sel ? ' selected' : ''}>${esc(v)}</option>`).join('');

/* ---------- router ---------- */
const views = { auto: vAuto, series: vSeries, cast: vCast, places: vPlaces, episodes: vEpisodes, voices: vVoices, assemble: vAssemble, free: vFree, settings: vSettings };
function route() {
  const h = location.hash.slice(1) || 'auto';
  let name = h, arg = '';
  if (h.startsWith('ep-')) { name = 'episodes'; arg = h.slice(3); }
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.v === name));
  const fn = views[name] || vSeries;
  view.innerHTML = '';
  if (name === 'episodes' && arg) vEpisode(arg); else fn();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);

/* ---------- ONE-BUTTON SEASON ---------- */
const STAGES = { queued: 'ממתין לכרטיס מסך פנוי בקאגל', running: 'בעבודה: כותב, מצייר, מצלם, מקליט ועורך', complete: 'הריצה הסתיימה', error: 'נעצר בשגיאה', cancel: 'בוטל' };
let pollT = null;
async function vAuto() {
  const K = await import('./js/kaggle.js');
  settings.kaggle ||= {}; settings.seasons ||= [];
  const kg = settings.kaggle;
  view.innerHTML = `
  <div class="hero">
    <div>
      <h1>סדרה שלמה בלחיצה אחת</h1>
      <p class="lead">כותבים רעיון בשורה – או משאירים ריק – ולוחצים. המערכת כותבת סדרה של 10 פרקים, יוצרת דמויות קבועות, מצלמת כל שוט, מקליטה קריינות וקולות ועורכת כל פרק. הכול רץ בחינם על כרטיס המסך של קאגל.</p>
    </div>
    <ol class="flow">
      <li><span>תסריט: עונה, דמויות, מיקומים ו-10 פרקים</span></li>
      <li><span>ליהוק: דיוקן קבוע לכל דמות</span></li>
      <li><span>צילום: פריים פתיחה ווידאו לכל שוט, באותן פנים</span></li>
      <li><span>סאונד: קריין וקולות באנגלית</span></li>
      <li><span>עריכה: 10 פרקים מוכנים + כתוביות</span></li>
    </ol>
  </div>
  <section class="card stack" id="kgBox"></section>
  <section class="card stack" style="margin-top:14px">
    <h2>סדרה חדשה</h2>
    <div><label for="idea">הרעיון (באנגלית או בעברית, אפשר להשאיר ריק)</label><textarea id="idea" placeholder="למשל: a detective in 1940s Jerusalem hunts a thief who steals only clocks"></textarea></div>
    <div class="f2"><div><label for="asp">פורמט</label><select id="asp"><option value="16:9">יוטיוב – רוחבי 16:9</option><option value="9:16">שורטס/טיקטוק – לאורך 9:16</option></select></div></div>
    <div class="row"><button class="rec" id="go" style="font-size:18px;padding:12px 26px">🎬 צור סדרה – 10 פרקים</button><span class="muted" id="goSt"></span></div>
    <p class="muted">כל שוט לוקח כ-20 דקות על כרטיס המסך, ולכן עונה (10 פרקים × 6 שוטים) דורשת כ-22 שעות מתוך 30 השעות שקאגל נותן בחינם כל שבוע. אם הריצה נעצרת אחרי 12 שעות, המערכת ממשיכה מאיפה שעצרה כשהעמוד הזה פתוח, או בלחיצה על "המשך".</p>
  </section>
  <h2 style="margin-top:26px">הסדרות שלי</h2>
  <div class="stack" id="seasons"></div>`;

  const drawKg = () => {
    const box = $('#kgBox');
    if (kg.token && kg.user) {
      box.innerHTML = `<div class="row"><span class="dot ok"></span><span>מחובר לקאגל בתור <strong class="ltr">${esc(kg.user)}</strong></span><span class="sp"></span><button class="ghost sm" id="kgOut">ניתוק</button></div>`;
      $('#kgOut').onclick = () => { settings.kaggle = {}; save(); vAuto(); };
      return;
    }
    box.innerHTML = `<h2>חיבור חד-פעמי לקאגל</h2>
      <ol class="flow">
        <li><span>פתח את <a href="https://www.kaggle.com/settings" target="_blank" rel="noopener">הגדרות קאגל</a> (חשבון עם טלפון מאומת).</span></li>
        <li><span>באזור API לחץ "Create New Token" והעתק את המפתח.</span></li>
        <li><span>הדבק כאן ולחץ חבר. המפתח נשמר רק במכשיר הזה.</span></li>
      </ol>
      <div class="row"><input id="tok" class="ltr" type="password" autocomplete="off" placeholder="KGAT_..." style="flex:1;min-width:220px"><button class="pri" id="tokGo">חבר</button></div>
      <span class="muted" id="tokSt"></span>`;
    $('#tokGo').onclick = async () => {
      const t = $('#tok').value.trim(); if (!t) return;
      $('#tokSt').textContent = 'בודק…';
      try { const u = await K.whoami(t); settings.kaggle = { token: t, user: u }; save(); toast('מחובר לקאגל ✓'); vAuto(); }
      catch (e) { $('#tokSt').textContent = 'שגיאה: ' + e.message; }
    };
  };
  drawKg();

  $('#go').onclick = async () => {
    if (!(kg.token && kg.user)) { toast('קודם מתחברים לקאגל – שלב אחד, פעם אחת'); $('#kgBox').scrollIntoView({ behavior: 'smooth' }); return; }
    const btn = $('#go'); btn.disabled = true; $('#goSt').textContent = 'שולח לקאגל…';
    const slug = 'series-season-' + Date.now().toString(36);
    const request = { idea: $('#idea').value.trim(), aspect: $('#asp').value, episodes: 10, shots: 6, preset: 'fast' };
    try {
      await K.launch(kg.token, kg.user, slug, request, false);
      settings.seasons.unshift({ slug, idea: request.idea, aspect: request.aspect, created: Date.now(), runs: 1, state: 'queued', episodes: [] });
      save(); toast('הסדרה בדרך! 🎬'); drawSeasons(); poll();
      $('#goSt').textContent = '';
    } catch (e) { $('#goSt').textContent = 'שגיאה: ' + e.message; }
    btn.disabled = false;
  };

  const ago = ms => { const m = Math.round((Date.now() - ms) / 60000); return m < 60 ? `${m} דק'` : `${Math.floor(m / 60)} שע' ${m % 60} דק'`; };
  function drawSeasons() {
    const box = $('#seasons'); if (!box) return;
    if (!settings.seasons.length) { box.innerHTML = '<div class="empty">עוד אין סדרות. לחץ על הכפתור האדום 👆</div>'; return; }
    box.innerHTML = '';
    settings.seasons.forEach(s => {
      const el = document.createElement('article'); el.className = 'card stack';
      const st = s.state === 'complete' && s.done ? 'הסדרה מוכנה! 🎉' : s.state === 'complete' ? `הושלמו ${s.progress || 0} שוטים – ממשיך בריצה הבאה` : STAGES[s.state] || s.state;
      el.innerHTML = `
        <div class="row"><span class="dot ${s.done ? 'ok' : s.state === 'error' ? 'todo' : 'gen'}"></span><strong class="ltr">${esc(s.title || s.idea || 'סדרה חדשה')}</strong><span class="sp"></span><span class="pill">ריצה ${s.runs} · לפני ${ago(s.created)}</span></div>
        <div>${esc(st)}${s.failure ? ` – <span class="muted ltr">${esc(s.failure)}</span>` : ''}</div>
        <div class="row">
          <button class="sm" data-r>רענן</button>
          ${!s.done && ['complete', 'error', 'cancel'].includes(s.state) ? '<button class="sm rec" data-c>המשך מאיפה שעצר</button>' : ''}
          <a class="btn sm" href="https://www.kaggle.com/code/${esc(kg.user)}/${esc(s.slug)}" target="_blank" rel="noopener">פתח בקאגל</a>
          <span class="sp"></span><button class="ghost sm" data-x>הסר מהרשימה</button>
        </div>
        ${s.log ? `<details><summary>יומן הריצה האחרונה</summary><div class="log">${esc(s.log)}</div></details>` : ''}
        <div class="grid" data-eps></div>`;
      const eps = el.querySelector('[data-eps]');
      (s.episodes || []).forEach(e => {
        const c = document.createElement('div'); c.className = 'stack';
        c.innerHTML = `<video controls playsinline preload="none"></video><div class="row"><strong class="ltr">${esc(e.name.replace(/\.mp4$/, ''))}</strong><span class="sp"></span><a class="btn sm" target="_blank" rel="noopener">הורדה</a>${e.srt ? '<a class="btn sm ghost" target="_blank" rel="noopener" data-srt>כתוביות</a>' : ''}</div>`;
        c.querySelector('video').src = e.url; c.querySelector('a').href = e.url;
        if (e.srt) c.querySelector('[data-srt]').href = e.srt;
        eps.append(c);
      });
      el.querySelector('[data-r]').onclick = () => refresh(s, true);
      const cb = el.querySelector('[data-c]'); if (cb) cb.onclick = () => resume(s);
      el.querySelector('[data-x]').onclick = async () => { if (await confirmDlg('להסיר את הסדרה מהרשימה? (בקאגל היא נשארת)')) { settings.seasons = settings.seasons.filter(x => x !== s); save(); drawSeasons(); } };
      box.append(el);
    });
  }
  async function resume(s) {
    try { await K.launch(kg.token, kg.user, s.slug, { idea: s.idea, aspect: s.aspect, episodes: 10, shots: 6, preset: 'fast' }, true); s.runs++; s.state = 'queued'; s.failure = ''; save(); drawSeasons(); toast('ממשיך ▶'); }
    catch (e) { toast('שגיאה: ' + e.message); }
  }
  async function refresh(s, manual) {
    try {
      const st = await K.status(kg.token, kg.user, s.slug);
      s.state = st.state; s.failure = st.failure;
      if (['complete', 'error', 'cancel'].includes(st.state)) {
        const { files, log } = await K.outputs(kg.token, kg.user, s.slug);
        const vids = files.filter(f => /season\/episodes\/.+\.mp4$/.test(f.fileName));
        s.episodes = vids.map(f => ({ name: f.fileName.split('/').pop(), url: f.url, srt: (files.find(x => x.fileName === f.fileName.replace(/\.mp4$/, '.srt')) || {}).url }))
          .sort((a, b) => a.name.localeCompare(b.name));
        s.progress = files.filter(f => /season\/clips\/.+\.mp4$/.test(f.fileName)).length;
        s.done = s.episodes.length >= 10;
        const stf = files.find(f => /season\/status\.json$/.test(f.fileName));
        if (stf) { try { const j = await K.readJSON(stf.url); s.title = j.title || s.title; if (j.stage === 'done') s.done = true; if (j.error) s.failure = j.error.slice(0, 300); } catch (e) {} }
        try { const L = JSON.parse(log); s.log = L.map(x => x.data || '').join('').split('\n').filter(Boolean).slice(-40).join('\n'); } catch (e) { s.log = String(log || '').slice(-4000); }
        // Ran out of session time with work left: continue automatically (at most 4 runs per season).
        if (!s.done && st.state === 'complete' && s.runs < 4 && !manual) await resume(s);
      }
      save(); drawSeasons();
    } catch (e) { if (manual) toast('שגיאה: ' + e.message); }
  }
  function poll() {
    clearInterval(pollT);
    const tick = () => { if (location.hash && location.hash !== '#auto') return; settings.seasons.filter(s => !s.done && !['error', 'cancel'].includes(s.state)).forEach(s => refresh(s, false)); };
    tick(); pollT = setInterval(tick, 90000);
  }
  drawSeasons(); if (kg.token) poll();
}

/* ---------- SERIES ---------- */
function vSeries() {
  const done = {
    bible: !!(proj.series.title && proj.series.logline),
    cast: proj.characters.length > 0,
    ep: proj.episodes.some(e => e.shots.length),
    clips: proj.episodes.some(e => e.shots.some(s => s.clip))
  };
  view.innerHTML = `
  <div class="hero">
    <div>
      <h1>${esc(proj.series.title) || 'הסדרה שלך מתחילה כאן'}</h1>
      <p class="lead">סטודיו אישי להפקת סדרה קולנועית ריאליסטית בעזרת כלי AI חינמיים. מגדירים פעם אחת את הסדרה והדמויות – והסטודיו מייצר פרומפטים עקביים לכל שוט, קולות, ומרכיב פרקים מוכנים ליוטיוב.</p>
    </div>
    <ol class="flow">
      <li><span>תנ"ך הסדרה – שם, ז'אנר, מראה ויזואלי ${done.bible ? '<span class="tool-ok">✓</span>' : ''}</span></li>
      <li><span>דמויות עם "זהות נעולה" + גיליון דמות ${done.cast ? '<span class="tool-ok">✓</span>' : ''}</span></li>
      <li><span>פרק = רשימת שוטים (AI כותב אותה) ${done.ep ? '<span class="tool-ok">✓</span>' : ''}</span></li>
      <li><span>מפיקים כל שוט בכלי חינמי ומעלים את הקליפ ${done.clips ? '<span class="tool-ok">✓</span>' : ''}</span></li>
      <li><span>הרכבה: פרק MP4 + כתוביות SRT מוכנים להעלאה</span></li>
    </ol>
  </div>
  <section class="card stack" id="f">
    <h2>תנ"ך הסדרה</h2>
    <div class="f2">
      <div><label for="s1">שם הסדרה</label><input id="s1" class="ltr" data-k="title" placeholder="e.g. The Last Signal"></div>
      <div><label for="s2">ז'אנר</label><input id="s2" class="ltr" data-k="genre" placeholder="sci-fi thriller"></div>
    </div>
    <div><label for="s3">לוגליין – הסיפור במשפט (באנגלית)</label><textarea id="s3" class="ltr" data-k="logline" placeholder="A night-shift radio operator receives a message from her own future…"></textarea></div>
    <div><label for="s4">טון, עולם וחוקים (באנגלית, ל-AI הכותב)</label><textarea id="s4" class="ltr" data-k="notes" placeholder="Slow-burn tension, minimal dialogue, set in a remote coastal town in winter…"></textarea></div>
    <div class="f2">
      <div><label for="s5">מראה קולנועי</label><select id="s5" data-k="look">${Object.entries(P.LOOKS).map(([k, v]) => `<option value="${k}">${v.he}</option>`).join('')}</select></div>
      <div><label for="s6">פורמט</label><select id="s6" data-k="aspect"><option value="16:9">16:9 – יוטיוב, רוחבי</option><option value="9:16">9:16 – שורטס/טיקטוק/רילס</option></select></div>
      <div><label for="s7">רזולוציה סופית</label><select id="s7" data-k="res"><option value="1080">1080p (Full HD)</option><option value="1440">1440p (2K)</option><option value="2160">2160p (4K – לאחר אפסקייל)</option><option value="720">720p (מהיר)</option></select></div>
      <div><label for="s8">פריימים לשנייה</label><select id="s8" data-k="fps"><option value="24">24 – קולנועי</option><option value="25">25</option><option value="30">30</option></select></div>
    </div>
    <div><label for="s9">תוספת למראה (באנגלית, אופציונלי)</label><input id="s9" class="ltr" data-k="lookExtra" placeholder="e.g. cold winter light, breath vapor"></div>
    <details><summary>כך נראה "בלוק המראה" שיתווסף לכל שוט</summary><div class="prompt" id="lookPrev"></div></details>
  </section>
  <section class="card stack" style="margin-top:14px">
    <h2>פרויקט</h2>
    <p class="muted">הכול נשמר רק במכשיר הזה. גבה לקובץ מדי פעם – הגיבוי כולל טקסטים והגדרות, לא קבצי וידאו.</p>
    <div class="row">
      <button id="exp">ייצוא גיבוי (JSON)</button>
      <label class="btn" style="margin:0" for="imp">ייבוא גיבוי</label><input id="imp" type="file" accept=".json,application/json" hidden>
      <button id="demo" class="ghost">טען סדרת דוגמה</button>
      <span class="sp"></span>
      <button id="reset" class="ghost">פרויקט חדש</button>
    </div>
  </section>`;
  const lp = () => $('#lookPrev').textContent = P.look(proj.series) || '(ריק – כתוב מראה מותאם אישית)';
  bind($('#f'), proj.series, lp); lp();
  $('#exp').onclick = () => download(new Blob([JSON.stringify(proj, null, 2)], { type: 'application/json' }), `${fileSafe(proj.series.title)}-backup.json`);
  $('#imp').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { const j = JSON.parse(await f.text()); if (!j.series || !Array.isArray(j.episodes)) throw new Error('קובץ לא תקין'); proj = migrate(j); save(); route(); toast('הפרויקט יובא'); }
    catch (err) { toast('ייבוא נכשל: ' + err.message); }
  };
  $('#demo').onclick = async () => { if (await confirmDlg('לטעון סדרת דוגמה? הפרויקט הנוכחי יוחלף (גבה קודם אם צריך).')) { proj = demoProject(); save(); route(); } };
  $('#reset').onclick = async () => { if (await confirmDlg('להתחיל פרויקט חדש? הפרויקט הנוכחי יימחק מהמכשיר.')) { proj = blankProject(); save(); route(); } };
}

/* ---------- CAST ---------- */
function vCast() {
  view.innerHTML = `
  <div class="row"><div><h1>דמויות</h1><p class="lead">הסוד לעקביות: תיאור מדויק ו"נעול" שחוזר מילה במילה בכל שוט, ותמונת רפרנס אחת שמשמשת לכל פריים. כתוב באנגלית.</p></div></div>
  <div class="row" style="margin-bottom:14px"><button class="pri" id="add">+ דמות חדשה</button></div>
  <div class="stack" id="list"></div>`;
  const list = $('#list');
  if (!proj.characters.length) list.innerHTML = `<div class="empty">אין עדיין דמויות. הוסף את הגיבור/ה הראשי/ת.</div>`;
  proj.characters.forEach(c => list.append(charCard(c)));
  $('#add').onclick = () => {
    const c = { id: uid(), name: 'New Character', role: '', personality: '', identity: {}, voice: { id: 'af_heart', speed: 1, desc: '' }, refs: [] };
    proj.characters.push(c); save(); vCast();
  };
}
function charCard(c) {
  const el = document.createElement('section');
  el.className = 'card stack';
  el.innerHTML = `
    <div class="row"><h2 style="margin:0" class="ltr">${esc(c.name)}</h2><span class="sp"></span><button class="ghost sm" data-del>מחק</button></div>
    <div class="f2">
      <div><label>שם</label><input class="ltr" data-k="name"></div>
      <div><label>תפקיד בסיפור</label><input class="ltr" data-k="role" placeholder="protagonist, radio operator"></div>
      <div><label>גיל</label><input class="ltr" data-k="identity.age" placeholder="34"></div>
      <div><label>מגדר</label><input class="ltr" data-k="identity.gender" placeholder="woman"></div>
      <div><label>מוצא / מראה אתני</label><input class="ltr" data-k="identity.ethnicity" placeholder="Mediterranean"></div>
      <div><label>מבנה גוף</label><input class="ltr" data-k="identity.build" placeholder="slim, tall"></div>
    </div>
    <div><label>פנים (צורה, עור, תווים)</label><input class="ltr" data-k="identity.face" placeholder="oval face, olive skin, high cheekbones, faint freckles"></div>
    <div class="f2">
      <div><label>שיער</label><input class="ltr" data-k="identity.hair" placeholder="shoulder-length wavy dark brown hair"></div>
      <div><label>עיניים</label><input class="ltr" data-k="identity.eyes" placeholder="hazel eyes"></div>
    </div>
    <div><label>תלבושת קבועה</label><input class="ltr" data-k="identity.wardrobe" placeholder="worn olive field jacket over a grey hoodie"></div>
    <div><label>סימנים מזהים</label><input class="ltr" data-k="identity.marks" placeholder="small scar above left eyebrow, silver ring"></div>
    <div><label>אישיות (לכותב ה-AI)</label><input class="ltr" data-k="personality" placeholder="guarded, sharp, dry humor"></div>
    <div class="f2">
      <div><label>קול חינמי (Kokoro)</label><select data-k="voice.id">${(window.__VOICES || []).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></div>
      <div><label>מהירות דיבור</label><select data-k="voice.speed"><option value="0.85">איטי</option><option value="0.95">רגוע</option><option value="1">רגיל</option><option value="1.1">מהיר</option></select></div>
    </div>
    <div><label>תיאור הקול (ל-Veo, שמייצר קול בעצמו)</label><input class="ltr" data-k="voice.desc" placeholder="low, slightly husky voice, calm"></div>
    <div><label>תמונות רפרנס (גיליון דמות / פריים אהוב)</label><div class="refs" data-refs></div>
      <div class="row" style="margin-top:8px"><label class="btn" style="margin:0">+ העלאת תמונה<input type="file" accept="image/*" multiple hidden data-up></label></div></div>
    <details><summary>בלוק הזהות (חוזר בכל שוט)</summary><div class="prompt" data-id></div><button class="sm" data-cid>העתק</button></details>
    <details><summary>פרומפט לגיליון דמות – צור פעם אחת, השתמש כרפרנס תמיד</summary>
      <p class="muted">הדבק באפליקציית Gemini (חינם), ב-Google Flow או ב-Qwen-Image-Edit. שמור את התמונה הטובה ביותר והעלה אותה כאן.</p>
      <div class="prompt" data-sheet></div><button class="sm" data-csheet>העתק</button></details>`;
  const upd = () => {
    el.querySelector('h2').textContent = c.name;
    el.querySelector('[data-id]').textContent = P.identity(c);
    el.querySelector('[data-sheet]').textContent = P.sheet(proj, c);
  };
  bind(el, c, upd); upd();
  const sp = el.querySelector('[data-k="voice.speed"]'); sp.value = String(c.voice?.speed ?? 1);
  sp.addEventListener('change', () => { c.voice.speed = Number(sp.value); save(); });
  el.querySelector('[data-cid]').onclick = () => copy(P.identity(c));
  el.querySelector('[data-csheet]').onclick = () => copy(P.sheet(proj, c));
  el.querySelector('[data-del]').onclick = async () => {
    if (!await confirmDlg(`למחוק את ${c.name}?`)) return;
    for (const r of c.refs || []) db.mediaDel(r);
    proj.characters = proj.characters.filter(x => x !== c);
    proj.episodes.forEach(e => e.shots.forEach(s => { s.chars = s.chars.filter(x => x !== c.id); if (s.speaker === c.id) s.speaker = ''; }));
    save(); vCast();
  };
  const refs = el.querySelector('[data-refs]');
  const drawRefs = async () => {
    refs.innerHTML = '';
    for (const r of c.refs || []) {
      const u = await db.mediaURL(r);
      const fg = document.createElement('figure');
      fg.innerHTML = `<img alt="רפרנס של ${esc(c.name)}" src="${u}"><button class="sm" title="הסר">×</button>`;
      fg.querySelector('button').onclick = async () => { c.refs = c.refs.filter(x => x !== r); await db.mediaDel(r); db.forgetURL(r); save(); drawRefs(); };
      refs.append(fg);
    }
    if (!(c.refs || []).length) refs.innerHTML = '<span class="muted">אין עדיין תמונה.</span>';
  };
  drawRefs();
  el.querySelector('[data-up]').onchange = async e => {
    for (const f of e.target.files) { const k = 'img_' + uid(); await db.mediaSet(k, f); (c.refs ||= []).push(k); }
    save(); drawRefs();
  };
  return el;
}

/* ---------- PLACES ---------- */
function vPlaces() {
  view.innerHTML = `<h1>מיקומים</h1><p class="lead">מיקום קבוע שחוזר באותו תיאור בכל שוט – כך החדר, הרחוב או החללית נראים אותו דבר לאורך הסדרה.</p>
  <div class="row" style="margin-bottom:14px"><button class="pri" id="add">+ מיקום חדש</button></div><div class="grid" id="list"></div>`;
  const list = $('#list');
  if (!proj.locations.length) list.innerHTML = `<div class="empty">אין עדיין מיקומים.</div>`;
  proj.locations.forEach(l => {
    const el = document.createElement('section'); el.className = 'card stack';
    el.innerHTML = `<div><label>שם</label><input class="ltr" data-k="name"></div>
      <div><label>תיאור ויזואלי (באנגלית)</label><textarea class="ltr" data-k="description" placeholder="a cramped radio room in a lighthouse, analog equipment, green CRT glow, rain on the window"></textarea></div>
      <details><summary>פרומפט לתמונת מיקום (Establishing)</summary><div class="prompt" data-p></div><button class="sm" data-c>העתק</button></details>
      <div class="row"><span class="sp"></span><button class="ghost sm" data-del>מחק</button></div>`;
    const u = () => el.querySelector('[data-p]').textContent = P.locationPlate(proj, l);
    bind(el, l, u); u();
    el.querySelector('[data-c]').onclick = () => copy(P.locationPlate(proj, l));
    el.querySelector('[data-del]').onclick = async () => { if (await confirmDlg('למחוק את המיקום?')) { proj.locations = proj.locations.filter(x => x !== l); save(); vPlaces(); } };
    list.append(el);
  });
  $('#add').onclick = () => { proj.locations.push({ id: uid(), name: 'New Location', description: '' }); save(); vPlaces(); };
}

/* ---------- EPISODES ---------- */
function stats(ep) {
  const n = ep.shots.length, ok = ep.shots.filter(s => s.status === 'ok').length, clips = ep.shots.filter(s => s.clip).length;
  const sec = ep.shots.reduce((a, s) => a + (Number(s.dur) || 0), 0);
  return { n, ok, clips, sec };
}
function vEpisodes() {
  view.innerHTML = `<h1>פרקים</h1><p class="lead">כל פרק הוא רשימת שוטים של 4–8 שניות. ה-AI כותב אותה בשבילך, ואתה עורך.</p>
  <div class="row" style="margin-bottom:14px"><button class="pri" id="add">+ פרק חדש</button></div><div class="ep-list" id="list"></div>`;
  const list = $('#list');
  if (!proj.episodes.length) list.innerHTML = `<div class="empty">אין עדיין פרקים.</div>`;
  [...proj.episodes].sort((a, b) => a.num - b.num).forEach(ep => {
    const s = stats(ep);
    const a = document.createElement('a'); a.className = 'ep'; a.href = '#ep-' + ep.id;
    a.innerHTML = `<span class="num">${ep.num}</span><span class="sp"><strong class="ltr" style="display:block">${esc(ep.title) || 'ללא שם'}</strong>
      <small class="muted">${s.n} שוטים · ~${Math.round(s.sec)} שנ' · ${s.clips} קליפים · ${s.ok} מאושרים</small>
      <span class="bar" style="display:block;margin-top:6px"><i style="width:${s.n ? Math.round(s.ok / s.n * 100) : 0}%"></i></span></span>`;
    list.append(a);
  });
  $('#add').onclick = () => {
    const num = proj.episodes.reduce((m, e) => Math.max(m, e.num), 0) + 1;
    const ep = { id: uid(), num, title: '', synopsis: '', shots: [] };
    proj.episodes.push(ep); save(); location.hash = 'ep-' + ep.id;
  };
}

function vEpisode(id) {
  const ep = proj.episodes.find(e => e.id === id);
  if (!ep) { location.hash = 'episodes'; return; }
  const s = stats(ep);
  view.innerHTML = `
  <p><a href="#episodes">→ כל הפרקים</a></p>
  <section class="card stack" id="epf">
    <div class="row"><h1 style="margin:0">פרק ${ep.num}</h1><span class="sp"></span><span class="pill">${s.n} שוטים · ~${Math.round(s.sec)} שנ'</span></div>
    <div class="f2"><div><label>שם הפרק</label><input class="ltr" data-k="title"></div><div><label>מספר</label><input type="number" min="1" data-k="num"></div></div>
    <div><label>מה קורה בפרק (באנגלית – רעיון כללי מספיק)</label><textarea class="ltr" data-k="synopsis" placeholder="Mara decodes the second message and realizes it names a date: tomorrow."></textarea></div>
  </section>
  <section class="card stack" style="margin-top:14px">
    <h2>חדר הכותבים (AI)</h2>
    <div class="f2">
      <div><label for="mins">אורך יעד</label><select id="mins"><option value="0.5">30 שניות (שורט)</option><option value="1" selected>דקה</option><option value="2">2 דקות</option><option value="3">3 דקות</option><option value="5">5 דקות</option></select></div>
      <div><label for="mode">איך לכתוב</label><select id="mode"><option value="api">אוטומטי – עם המפתח החינמי שלי</option><option value="manual">ידני – אעתיק לצ'אט חינמי ואדביק תשובה</option></select></div>
    </div>
    <div id="manualBox" class="stack" hidden>
      <p class="muted">1) העתק את הבריף · 2) הדבק ב-Gemini / ChatGPT / Claude בחינם · 3) הדבק כאן את ה-JSON שקיבלת.</p>
      <button id="cpBrief" class="sm">העתק בריף</button>
      <textarea id="paste" class="ltr" placeholder='{"title": "...", "shots": [...]}'></textarea>
    </div>
    <div class="row"><button class="rec" id="write">${ep.shots.length ? 'כתוב מחדש את רשימת השוטים' : 'כתוב את הפרק'}</button><button class="ghost" id="addShot">+ שוט ידני</button><span class="muted" id="wStat"></span></div>
  </section>
  <section style="margin-top:14px">
    <div class="row" style="margin-bottom:10px"><h2 style="margin:0">רשימת שוטים</h2><span class="sp"></span>
      <label for="eng" style="margin:0">מנוע ברירת מחדל</label>
      <select id="eng" style="width:auto">${opts({ veo: 'Google Flow / Veo', kling: 'Kling', wan: 'Wan 2.2 (קוד פתוח)' }, ep.engine || 'veo')}</select></div>
    <div class="stack" id="shots"></div>
  </section>
  <section class="card stack" style="margin-top:14px">
    <h2>מנוע חינמי בקאגל (Wan 2.2)</h2>
    <p class="muted">מפיק את השוטים על GPU חינמי, בלי מכסה יומית. לכל שוט צריך פריים פתיחה. ייצא קובץ עבודה, העלה אותו למחברת בקאגל, ובסוף ייבא לכאן את הקליפים – הם יתחברו לשוטים לבד.</p>
    <div class="row">
      <select id="kgWhich" style="width:auto"><option value="wan">שוטים שהמנוע שלהם Wan 2.2</option><option value="noclip">כל שוט בלי קליפ</option><option value="all">כל השוטים</option></select>
      <button class="pri" id="kgExp">ייצוא קובץ עבודה לקאגל</button>
      <label class="btn" style="margin:0">ייבוא קליפים מקאגל<input type="file" accept="video/mp4,video/*" multiple hidden id="kgImp"></label>
      <a class="btn" href="https://www.kaggle.com/code" target="_blank" rel="noopener">פתח את קאגל</a>
    </div>
    <span class="muted" id="kgSt"></span>
  </section>
  <section class="card stack" style="margin-top:14px">
    <h2>מטא-דאטה ליוטיוב</h2><div class="prompt" id="yt"></div>
    <div class="row"><button class="sm" id="cyt">העתק</button><a class="btn" href="#assemble">להרכבת הפרק ←</a></div>
  </section>`;
  bind($('#epf'), ep, () => $('#yt').textContent = P.youtube(proj, ep));
  $('#yt').textContent = P.youtube(proj, ep);
  $('#cyt').onclick = () => copy(P.youtube(proj, ep));
  $('#eng').onchange = e => { ep.engine = e.target.value; save(); drawShots(); };
  const mode = $('#mode');
  mode.value = settings.keys?.[settings.provider] ? 'api' : 'manual';
  const syncMode = () => $('#manualBox').hidden = mode.value !== 'manual';
  mode.onchange = syncMode; syncMode();
  const brief = () => AI.episodeBrief(proj, ep, { minutes: Number($('#mins').value) });
  $('#cpBrief').onclick = () => copy(brief());
  $('#addShot').onclick = () => { ep.shots.push(AI.toShots(proj, { shots: [{}] }, uid)[0]); save(); drawShots(); };
  $('#write').onclick = async () => {
    if (ep.shots.some(x => x.clip) && !await confirmDlg('לפרק כבר יש קליפים. כתיבה מחדש תחליף את רשימת השוטים (הקליפים יישארו שמורים במכשיר אך לא משויכים). להמשיך?')) return;
    const st = $('#wStat'), btn = $('#write');
    try {
      let text;
      if (mode.value === 'manual') { text = $('#paste').value; if (!text.trim()) { toast('הדבק קודם את התשובה מהצ\'אט'); return; } }
      else { btn.disabled = true; st.textContent = 'הכותב עובד… (10–40 שניות)'; text = await AI.ask(settings, brief()); }
      const data = AI.parseJSON(text);
      const shots = AI.toShots(proj, data, uid);
      if (!shots.length) throw new Error('לא התקבלו שוטים');
      ep.shots = shots;
      if (data.title && !ep.title) ep.title = data.title;
      if (data.synopsis && !ep.synopsis) ep.synopsis = data.synopsis;
      save(); toast(`נכתבו ${shots.length} שוטים`); vEpisode(ep.id);
    } catch (e) { st.textContent = ''; toast('שגיאה: ' + e.message); }
    finally { btn.disabled = false; }
  };
  $('#kgExp').onclick = async () => {
    const which = $('#kgWhich').value;
    const sel = ep.shots.map((s, i) => ({ s, code: `E${String(ep.num).padStart(2, '0')}-S${String(i + 1).padStart(2, '0')}` }))
      .filter(({ s }) => which === 'all' || (which === 'noclip' ? !s.clip : (s.engine || ep.engine || 'veo') === 'wan'));
    const missing = sel.filter(x => !x.s.frame).map(x => x.code);
    const ready = sel.filter(x => x.s.frame);
    if (!ready.length) { $('#kgSt').textContent = sel.length ? `לאף שוט אין פריים פתיחה (${missing.join(', ')}). העלה פריים לכל שוט קודם.` : 'אין שוטים מתאימים – בחר מנוע "Wan 2.2" לשוטים או אפשרות אחרת.'; return; }
    $('#kgSt').textContent = 'מכין…';
    const shots = [];
    for (const { s, code } of ready) {
      shots.push({ id: s.id, code, seconds: Number(s.dur) || 5, seed: seedOf(s.id),
        prompt: P.wan(proj, ep, s).split('\n\nNegative prompt:\n')[0],
        negative: P.wan(proj, ep, s).split('\n\nNegative prompt:\n')[1] || P.NEG,
        image: await imageData(await db.mediaGet(s.frame)) });
    }
    const job = { v: 1, series: proj.series.title, episode: ep.num, aspect: proj.series.aspect, shots };
    download(new Blob([JSON.stringify(job)], { type: 'application/json' }), `${fileSafe(proj.series.title)}-E${String(ep.num).padStart(2, '0')}-series-job.json`);
    $('#kgSt').textContent = `יוצאו ${shots.length} שוטים.` + (missing.length ? ` דולגו בלי פריים פתיחה: ${missing.join(', ')}` : '');
  };
  $('#kgImp').onchange = async e => {
    let n = 0;
    for (const f of e.target.files) {
      const sh = ep.shots.find(s => f.name.includes(s.id)) || proj.episodes.flatMap(x => x.shots).find(s => f.name.includes(s.id));
      if (!sh) continue;
      if (sh.clip) { await db.mediaDel(sh.clip); db.forgetURL(sh.clip); }
      sh.clip = 'vid_' + uid(); await db.mediaSet(sh.clip, f); if (sh.status === 'todo') sh.status = 'gen'; n++;
    }
    save(); toast(`חוברו ${n} קליפים`); vEpisode(ep.id);
  };
  const drawShots = () => {
    const box = $('#shots'); box.innerHTML = '';
    if (!ep.shots.length) { box.innerHTML = '<div class="empty">אין שוטים עדיין – לחץ "כתוב את הפרק".</div>'; return; }
    ep.shots.forEach((sh, i) => box.append(shotCard(ep, sh, i, drawShots)));
  };
  drawShots();
}

function shotCard(ep, sh, i, redraw) {
  const el = document.createElement('article'); el.className = 'slate';
  const eng = sh.engine || ep.engine || 'veo';
  const charOpts = proj.characters.map(c => `<label class="pill" style="cursor:pointer"><input type="checkbox" value="${c.id}" ${sh.chars.includes(c.id) ? 'checked' : ''} style="width:auto;min-height:0;margin-inline-end:4px">${esc(c.name)}</label>`).join(' ') || '<span class="muted">אין דמויות</span>';
  el.innerHTML = `
  <div class="slate-h"><span class="dot ${sh.status}"></span><b>${ep.num}-${String(i + 1).padStart(2, '0')}</b>
    <span class="muted ltr" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(sh.scene)}</span><span class="sp"></span>
    <button class="ghost sm" data-up title="הזז למעלה" ${i === 0 ? 'disabled' : ''}>↑</button>
    <button class="ghost sm" data-down title="הזז למטה" ${i === ep.shots.length - 1 ? 'disabled' : ''}>↓</button></div>
  <div class="slate-b">
    <div class="ltr">${esc(sh.action) || '<span class="muted">(אין תיאור פעולה)</span>'}</div>
    ${sh.line ? `<div class="dlg-line"><strong>${esc(proj.characters.find(c => c.id === sh.speaker)?.name || '?')}</strong>${sh.emotion ? ` <em class="muted">(${esc(sh.emotion)})</em>` : ''}: “${esc(sh.line)}”</div>` : ''}
    <div class="row">
      <select data-eng style="width:auto">${opts({ veo: 'Veo / Flow', kling: 'Kling', wan: 'Wan 2.2' }, eng)}</select>
      <button class="pri sm" data-cp>העתק פרומפט וידאו</button>
      <button class="sm" data-cf>העתק פרומפט פריים</button>
      <span class="sp"></span>
      <select data-k="status" style="width:auto"><option value="todo">לביצוע</option><option value="gen">בהפקה</option><option value="ok">מאושר</option></select>
    </div>
    <details><summary>הצג פרומפטים</summary>
      <label>וידאו (${eng === 'veo' ? 'Veo – כולל דיאלוג ושפתיים' : eng === 'kling' ? 'Kling – עם פריים פתיחה' : 'Wan 2.2 – קוד פתוח'})</label><div class="prompt" data-pv></div>
      <label style="margin-top:10px">פריים פתיחה (צרף את תמונות הרפרנס של הדמויות)</label><div class="prompt" data-pf></div>
    </details>
    <details><summary>עריכת השוט</summary><div class="stack">
      <div><label>כותרת סצנה</label><input class="ltr" data-k="scene"></div>
      <div class="f2">
        <div><label>מיקום</label><select data-k="loc"><option value="">—</option>${proj.locations.map(l => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></div>
        <div><label>זמן/אווירה</label><input class="ltr" data-k="time" placeholder="night, heavy rain"></div>
        <div><label>גודל שוט</label><select data-k="type">${opts(P.SHOT_TYPES)}</select></div>
        <div><label>תנועת מצלמה</label><select data-k="move">${opts(P.MOVES)}</select></div>
      </div>
      <div><label>דמויות בפריים</label><div class="row" data-chars>${charOpts}</div></div>
      <div><label>פעולה</label><textarea class="ltr" data-k="action"></textarea></div>
      <div class="f2">
        <div><label>דובר/ת</label><select data-k="speaker"><option value="">— אין דיאלוג —</option>${proj.characters.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
        <div><label>איך נאמר</label><input class="ltr" data-k="emotion" placeholder="whispering, afraid"></div>
      </div>
      <div><label>שורת דיאלוג (אנגלית)</label><input class="ltr" data-k="line"></div>
      <div class="f2"><div><label>סאונד סביבה</label><input class="ltr" data-k="sound" placeholder="rain on glass, radio static"></div>
        <div><label>אורך (שניות)</label><input type="number" min="3" max="10" data-k="dur"></div></div>
      <div class="row"><span class="sp"></span><button class="ghost sm" data-del>מחק שוט</button></div>
    </div></details>
    <div class="stack" data-media></div>
  </div>`;
  const pv = () => P.forEngine(sh.engine || ep.engine || 'veo', proj, ep, sh);
  const pf = () => P.frame(proj, ep, sh);
  const upd = () => { el.querySelector('[data-pv]').textContent = pv(); el.querySelector('[data-pf]').textContent = pf(); el.querySelector('.dot').className = 'dot ' + sh.status; };
  bind(el, sh, upd); upd();
  el.querySelector('[data-eng]').onchange = e => { sh.engine = e.target.value; save(); redraw(); };
  el.querySelector('[data-cp]').onclick = () => { copy(pv()); if (sh.status === 'todo') { sh.status = 'gen'; save(); upd(); el.querySelector('[data-k="status"]').value = 'gen'; } };
  el.querySelector('[data-cf]').onclick = () => copy(pf());
  el.querySelector('[data-chars]').addEventListener('change', e => {
    if (e.target.type !== 'checkbox') return;
    sh.chars = [...el.querySelectorAll('[data-chars] input:checked')].map(x => x.value); save(); upd();
  });
  const move = d => { const j = i + d; [ep.shots[i], ep.shots[j]] = [ep.shots[j], ep.shots[i]]; save(); redraw(); };
  el.querySelector('[data-up]').onclick = () => move(-1);
  el.querySelector('[data-down]').onclick = () => move(1);
  el.querySelector('[data-del]').onclick = async () => { if (await confirmDlg('למחוק את השוט?')) { ep.shots.splice(i, 1); save(); redraw(); } };
  drawMedia(el.querySelector('[data-media]'), sh);
  return el;
}

async function drawMedia(box, sh) {
  const sp = proj.characters.find(c => c.id === sh.speaker);
  box.innerHTML = `
    <div class="row">
      ${sh.frame ? `<img data-fimg alt="פריים פתיחה" style="width:112px;height:63px;object-fit:cover;border-radius:6px;border:1px solid var(--line)">` : ''}
      <label class="btn" style="margin:0">${sh.frame ? 'החלף פריים פתיחה' : '🖼 פריים פתיחה'}<input type="file" accept="image/*" hidden data-frame></label>
      ${sh.frame ? '<button class="ghost sm" data-fdel>הסר פריים</button>' : ''}
    </div>
    <div class="row">
      <label class="btn" style="margin:0">${sh.clip ? 'החלף קליפ' : '⬆ העלה קליפ שהופק'}<input type="file" accept="video/*" hidden data-clip></label>
      ${sh.line && sp ? `<button data-tts>${sh.voice ? 'צור קול מחדש' : 'צור קול חינמי לשורה'}</button>` : ''}
      ${sh.clip ? `<label for="am_${sh.id}" style="margin:0">סאונד</label><select id="am_${sh.id}" style="width:auto" data-am>${opts({ auto: 'אוטומטי', original: 'מקורי מהקליפ', voice: 'הקול שנוצר', mix: 'שילוב' }, sh.audio || 'auto')}</select>` : ''}
      <span class="muted" data-st></span>
    </div>
    ${sh.clip ? `<video controls playsinline preload="metadata" data-v></video>` : ''}
    ${sh.voice ? `<audio controls data-a></audio>` : ''}`;
  if (sh.frame) box.querySelector('[data-fimg]').src = await db.mediaURL(sh.frame);
  box.querySelector('[data-frame]').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    if (sh.frame) { await db.mediaDel(sh.frame); db.forgetURL(sh.frame); }
    sh.frame = 'img_' + uid(); await db.mediaSet(sh.frame, f); save(); drawMedia(box, sh);
  };
  const fd = box.querySelector('[data-fdel]');
  if (fd) fd.onclick = async () => { await db.mediaDel(sh.frame); db.forgetURL(sh.frame); sh.frame = ''; save(); drawMedia(box, sh); };
  if (sh.clip) box.querySelector('[data-v]').src = await db.mediaURL(sh.clip);
  if (sh.voice) box.querySelector('[data-a]').src = await db.mediaURL(sh.voice);
  box.querySelector('[data-clip]').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    if (sh.clip) { await db.mediaDel(sh.clip); db.forgetURL(sh.clip); }
    sh.clip = 'vid_' + uid(); await db.mediaSet(sh.clip, f);
    if (sh.status === 'todo') sh.status = 'gen';
    save(); drawMedia(box, sh); toast('הקליפ נשמר – סמן "מאושר" כשהוא טוב');
  };
  const am = box.querySelector('[data-am]'); if (am) am.onchange = () => { sh.audio = am.value; save(); };
  const tb = box.querySelector('[data-tts]');
  if (tb) tb.onclick = async () => {
    const st = box.querySelector('[data-st]'); tb.disabled = true;
    try {
      const { speak } = await import('./js/tts.js');
      st.textContent = 'טוען מודל קול…';
      const blob = await speak(sh.line, sp.voice?.id || 'af_heart', sp.voice?.speed || 1, (p, t) => st.textContent = `מוריד מודל קול (פעם אחת): ${t}`);
      if (sh.voice) { await db.mediaDel(sh.voice); db.forgetURL(sh.voice); }
      sh.voice = 'aud_' + uid(); await db.mediaSet(sh.voice, blob); save(); drawMedia(box, sh);
    } catch (e) { st.textContent = ''; toast('יצירת הקול נכשלה: ' + e.message); tb.disabled = false; }
  };
}

/* ---------- VOICES ---------- */
async function vVoices() {
  const { VOICES } = await import('./js/tts.js');
  view.innerHTML = `<h1>קולות</h1>
  <p class="lead">קולות אנגלית איכותיים שנוצרים בתוך הדפדפן שלך עם Kokoro – חינם, בלי הגבלה ובלי חשבון. בפעם הראשונה המודל יורד (~90MB) ונשמר. ב-Veo הקול נוצר יחד עם הווידאו כולל סנכרון שפתיים, ולכן שם זה לא נדרש.</p>
  <section class="card stack">
    <div class="f2"><div><label for="vv">קול</label><select id="vv">${VOICES.map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></div>
    <div><label for="vs">מהירות</label><select id="vs"><option value="0.85">איטי</option><option value="1" selected>רגיל</option><option value="1.1">מהיר</option></select></div></div>
    <div><label for="vt">טקסט לבדיקה</label><textarea id="vt" class="ltr">The signal came back at 3:14 a.m. Same frequency. Same voice. Mine.</textarea></div>
    <div class="row"><button class="rec" id="go">השמע</button><button id="dl" hidden>הורד WAV</button><span class="muted" id="st"></span></div>
    <div class="prog" hidden id="pg"><i></i></div>
    <audio controls id="au" hidden></audio>
  </section>
  <section class="card stack" style="margin-top:14px">
    <h2>יצירת כל הקולות של פרק בבת אחת</h2>
    <div class="row"><select id="ep" style="width:auto">${proj.episodes.map(e => `<option value="${e.id}">פרק ${e.num}: ${esc(e.title)}</option>`).join('')}</select>
      <button id="all" ${proj.episodes.length ? '' : 'disabled'}>צור קולות לכל השורות</button><span class="muted" id="st2"></span></div>
  </section>`;
  let last;
  const prog = (p, t) => { $('#pg').hidden = false; $('#pg i').style.width = Math.round(p * 100) + '%'; $('#st').textContent = 'מוריד מודל: ' + t; };
  $('#go').onclick = async () => {
    const { speak } = await import('./js/tts.js');
    $('#go').disabled = true; $('#st').textContent = 'מכין…';
    try {
      last = await speak($('#vt').value, $('#vv').value, Number($('#vs').value), prog);
      const a = $('#au'); a.hidden = false; a.src = URL.createObjectURL(last); a.play().catch(() => {});
      $('#dl').hidden = false; $('#st').textContent = ''; $('#pg').hidden = true;
    } catch (e) { $('#st').textContent = 'שגיאה: ' + e.message; }
    $('#go').disabled = false;
  };
  $('#dl').onclick = () => last && download(last, 'voice.wav');
  $('#all').onclick = async () => {
    const ep = proj.episodes.find(e => e.id === $('#ep').value); if (!ep) return;
    const { speak } = await import('./js/tts.js');
    const todo = ep.shots.filter(s => s.line && s.speaker && !s.voice);
    if (!todo.length) { $('#st2').textContent = 'אין שורות חדשות ליצירה'; return; }
    $('#all').disabled = true;
    try {
      for (let i = 0; i < todo.length; i++) {
        const s = todo[i], c = proj.characters.find(x => x.id === s.speaker); if (!c) continue;
        $('#st2').textContent = `${i + 1}/${todo.length}…`;
        const b = await speak(s.line, c.voice?.id, c.voice?.speed || 1, (p, t) => $('#st2').textContent = 'מוריד מודל: ' + t);
        s.voice = 'aud_' + uid(); await db.mediaSet(s.voice, b); save();
      }
      $('#st2').textContent = `נוצרו ${todo.length} קולות ✓`;
    } catch (e) { $('#st2').textContent = 'שגיאה: ' + e.message; }
    $('#all').disabled = false;
  };
}

/* ---------- ASSEMBLE ---------- */
function vAssemble() {
  view.innerHTML = `<h1>הרכבת פרק</h1>
  <p class="lead">מחבר את הקליפים של הפרק לסרטון אחד: מיישר רזולוציה ופריימים, מוסיף את הקולות, ומייצר קובץ כתוביות SRT להעלאה ליוטיוב. העיבוד רץ בדפדפן – במחשב זה מהיר יותר מאשר בטלפון.</p>
  <section class="card stack">
    <div class="f2">
      <div><label for="ep">פרק</label><select id="ep">${proj.episodes.map(e => `<option value="${e.id}">פרק ${e.num}: ${esc(e.title)}</option>`).join('')}</select></div>
      <div><label for="which">אילו שוטים</label><select id="which"><option value="ok">רק מאושרים</option><option value="all">כל מי שיש לו קליפ</option></select></div>
      <div><label for="q">איכות</label><select id="q"><option value="16">מקסימלית (CRF 16, איטי)</option><option value="18" selected>גבוהה מאוד (CRF 18)</option><option value="21">טובה, קובץ קטן</option></select></div>
      <div><label for="fade">פתיחה/סגירה</label><select id="fade"><option value="1">פייד מהשחור ואליו</option><option value="0">בלי</option></select></div>
    </div>
    <div id="sum" class="muted"></div>
    <div class="row"><button class="rec" id="go">הרכב פרק</button><span class="muted" id="st"></span></div>
    <div class="prog" id="pg" hidden><i></i></div>
    <details><summary>יומן עיבוד</summary><div class="log" id="log"></div></details>
    <div id="out" class="stack"></div>
  </section>`;
  if (!proj.episodes.length) { $('#go').disabled = true; $('#sum').textContent = 'אין פרקים עדיין.'; return; }
  const pick = () => {
    const ep = proj.episodes.find(e => e.id === $('#ep').value);
    const shots = ep.shots.filter(s => s.clip && ($('#which').value === 'all' || s.status === 'ok'));
    return { ep, shots };
  };
  const sum = () => { const { ep, shots } = pick(); $('#sum').textContent = `${shots.length} מתוך ${ep.shots.length} שוטים ייכנסו לפרק (לפי הסדר ברשימת השוטים).`; $('#go').disabled = !shots.length; };
  $('#ep').onchange = sum; $('#which').onchange = sum; sum();
  $('#go').onclick = async () => {
    const { ep, shots } = pick();
    const res = Number(proj.series.res) || 1080;
    const vertical = proj.series.aspect === '9:16';
    const w = vertical ? res : Math.round(res * 16 / 9 / 2) * 2, h = vertical ? Math.round(res * 16 / 9 / 2) * 2 : res;
    $('#go').disabled = true; $('#pg').hidden = false; $('#out').innerHTML = '';
    const log = $('#log'); log.textContent = '';
    try {
      $('#st').textContent = 'טוען מנוע וידאו (~31MB, פעם אחת)…';
      const { assemble } = await import('./js/assemble.js');
      const items = [];
      for (const s of shots) {
        items.push({ clip: await db.mediaGet(s.clip), voice: s.voice ? await db.mediaGet(s.voice) : null, audio: s.audio || 'auto', line: s.line });
      }
      const t0 = Date.now();
      const r = await assemble(items, {
        w, h, fps: Number(proj.series.fps) || 24, crf: Number($('#q').value), preset: 'veryfast', fade: $('#fade').value === '1',
        onStep: (i, n, label) => { $('#st').textContent = label; $('#pg i').style.width = Math.round(i / n * 100) + '%'; },
        onLog: m => { log.textContent += m + '\n'; if (log.textContent.length > 20000) log.textContent = log.textContent.slice(-15000); log.scrollTop = log.scrollHeight; }
      });
      $('#pg i').style.width = '100%';
      $('#st').textContent = `מוכן תוך ${Math.round((Date.now() - t0) / 1000)} שנ' · ${(r.video.size / 1048576).toFixed(1)}MB · ${w}×${h}`;
      const name = `${fileSafe(proj.series.title)}-E${String(ep.num).padStart(2, '0')}`;
      $('#out').innerHTML = `<video controls playsinline></video><div class="row"><button class="pri" id="dv">הורד MP4</button><button id="ds">הורד כתוביות SRT</button><button id="cy">העתק מטא-דאטה ליוטיוב</button></div>
        <p class="muted">ביוטיוב: סמן "Altered or synthetic content" בעת ההעלאה – זו דרישת המדיניות לתוכן ריאליסטי שנוצר ב-AI.</p>`;
      $('#out video').src = URL.createObjectURL(r.video);
      $('#dv').onclick = () => download(r.video, name + '.mp4');
      $('#ds').onclick = () => download(r.srt, name + '.srt');
      $('#cy').onclick = () => copy(P.youtube(proj, ep));
    } catch (e) { $('#st').textContent = 'שגיאה: ' + e.message; }
    $('#go').disabled = false;
  };
}

/* ---------- FREE TOOLS ---------- */
function vFree() {
  const day = today();
  if (settings.credits?.day !== day) settings.credits = { day, used: {} };
  view.innerHTML = `<h1>ארגז הכלים החינמי</h1>
  <p class="lead">הכלים החינמיים החזקים ביותר שמצאתי (מעודכן לדצמבר 2026). המכסות משתנות לעיתים קרובות – בדוק בעמוד של כל כלי. סמן מה ניצלת היום; הרשימה מתאפסת כל בוקר.</p>
  <h2>מכסות יומיות לווידאו</h2>
  <div class="grid" id="cr"></div>
  ${FREE.map(sec => `<h2 style="margin-top:28px">${esc(sec.title)}</h2><p class="muted">${esc(sec.note || '')}</p>
    <div class="scroll"><table><thead><tr><th>כלי</th><th>מה מקבלים בחינם</th><th>שימוש בסטודיו</th></tr></thead><tbody>
    ${sec.items.map(t => `<tr><td><a href="${esc(t.url)}" target="_blank" rel="noopener"><strong>${esc(t.name)}</strong></a></td><td>${esc(t.free)}</td><td>${esc(t.use)}</td></tr>`).join('')}
    </tbody></table></div>`).join('')}
  <section class="card stack" style="margin-top:28px"><h2>שיטת העבודה המומלצת לאיכות מקסימלית בחינם</h2><ol class="flow">
    <li><span>גיליון דמות לכל דמות: אפליקציית Gemini או Google Flow (חינם) → בחר את התמונה הטובה והעלה לסטודיו.</span></li>
    <li><span>שוטים עם דיאלוג → Veo ב-Google Flow: הקול, סנכרון השפתיים והסאונד נוצרים יחד. השתמש ב"Ingredients/Frames" עם תמונת הרפרנס.</span></li>
    <li><span>שוטים בלי דיאלוג / אקשן → Kling (image-to-video מפריים פתיחה) או Wan 2.2 בקאגל – בלי הגבלה יומית.</span></li>
    <li><span>שורות דיאלוג לשוטים שלא מ-Veo → קול Kokoro בסטודיו (מצב סאונד "הקול שנוצר").</span></li>
    <li><span>מוזיקה: ספריית האודיו של יוטיוב (חינם ובלי זכויות) – מוסיפים בעורך של יוטיוב או ב-CapCut.</span></li>
    <li><span>הרכבה כאן → MP4 + SRT → העלאה. לגימור 4K: אפסקייל עם SeedVR2 בקאגל.</span></li>
  </ol></section>`;
  const cr = $('#cr');
  CREDITS.forEach(c => {
    const used = settings.credits.used[c.id] || 0;
    const el = document.createElement('div'); el.className = 'card stack';
    el.innerHTML = `<div class="row"><strong>${esc(c.name)}</strong><span class="sp"></span><span class="pill">${esc(c.reset)}</span></div>
      <small class="muted">${esc(c.allow)}</small>
      <div class="row"><button class="sm" data-m>−</button><span><b>${used}</b> / ${c.clips} קליפים היום</span><button class="sm" data-p>+</button><span class="sp"></span><a class="btn" href="${esc(c.url)}" target="_blank" rel="noopener">פתח</a></div>
      <div class="bar"><i style="width:${Math.min(100, used / c.clips * 100)}%;background:${used >= c.clips ? 'var(--rec)' : 'var(--ok)'}"></i></div>`;
    el.querySelector('[data-p]').onclick = () => { settings.credits.used[c.id] = used + 1; save(); vFree(); };
    el.querySelector('[data-m]').onclick = () => { settings.credits.used[c.id] = Math.max(0, used - 1); save(); vFree(); };
    cr.append(el);
  });
}

/* ---------- SETTINGS ---------- */
async function vSettings() {
  const u = await db.usage();
  view.innerHTML = `<h1>הגדרות</h1>
  <section class="card stack" id="sf">
    <h2>מפתח AI חינמי לכתיבת פרקים</h2>
    <p class="muted">המפתח נשמר רק במכשיר הזה ונשלח ישירות לספק. בלי מפתח – אפשר להשתמש במצב הידני בכל פרק.</p>
    <div><label for="pv">ספק</label><select id="pv" data-k="provider">${Object.entries(AI.PROVIDERS).map(([k, v]) => `<option value="${k}">${esc(v.name)}</option>`).join('')}</select></div>
    <div id="pk"></div>
    <div class="row"><button id="test">בדוק חיבור</button><span class="muted" id="ts"></span></div>
  </section>
  <section class="card stack" style="margin-top:14px">
    <h2>אחסון במכשיר</h2>
    <p class="muted">${u ? `בשימוש: ${(u.usage / 1048576).toFixed(0)}MB מתוך כ-${(u.quota / 1073741824).toFixed(1)}GB זמינים.` : 'לא ניתן למדוד.'} קליפים נשמרים בדפדפן – גבה את הפרקים המוגמרים בהורדה.</p>
    <div class="row"><button id="pers">בקש אחסון קבוע (שהדפדפן לא ימחק)</button><span class="muted" id="ps"></span></div>
  </section>`;
  const drawKey = () => {
    const pv = settings.provider, P0 = AI.PROVIDERS[pv];
    $('#pk').innerHTML = `<div class="f2"><div><label for="key">מפתח API</label><input id="key" class="ltr" type="password" autocomplete="off" value="${esc(settings.keys[pv] || '')}"></div>
      <div><label for="mdl">מודל</label><input id="mdl" class="ltr" value="${esc(settings.models[pv] || P0.model)}"></div></div>
      <p><a href="${P0.keyUrl}" target="_blank" rel="noopener">קבל מפתח חינמי ב-${esc(P0.name)} ←</a></p>`;
    $('#key').oninput = e => { settings.keys[pv] = e.target.value.trim(); save(); };
    $('#mdl').oninput = e => { settings.models[pv] = e.target.value.trim(); save(); };
  };
  bind($('#sf'), settings, el => el.id === 'pv' && drawKey()); drawKey();
  $('#test').onclick = async () => {
    $('#ts').textContent = 'בודק…';
    try { const t = await AI.ask(settings, 'Reply with JSON {"ok":true}'); $('#ts').textContent = /ok/i.test(t) ? 'מחובר ✓' : 'התקבלה תשובה: ' + t.slice(0, 60); }
    catch (e) { $('#ts').textContent = 'שגיאה: ' + e.message; }
  };
  $('#pers').onclick = async () => { $('#ps').textContent = (await db.persist()) ? 'אושר ✓' : 'הדפדפן לא אישר (בדרך כלל מאושר אחרי התקנה כאפליקציה/סימנייה)'; };
}

/* ---------- dialog ---------- */
function confirmDlg(msg) {
  return new Promise(res => {
    const d = $('#dlg');
    $('#dlgBody').innerHTML = `<p style="margin-top:0">${esc(msg)}</p><div class="row"><span class="sp"></span><button value="no">ביטול</button><button value="yes" class="rec">אישור</button></div>`;
    d.onclose = () => res(d.returnValue === 'yes');
    d.returnValue = ''; d.showModal();
  });
}

/* ---------- data ---------- */
function migrate(p) {
  const b = blankProject();
  p.series = { ...b.series, ...(p.series || {}) };
  p.characters ||= []; p.locations ||= []; p.episodes ||= [];
  p.characters.forEach(c => { c.identity ||= {}; c.voice ||= { id: 'af_heart', speed: 1, desc: '' }; c.refs ||= []; });
  p.episodes.forEach(e => { e.shots ||= []; e.shots.forEach(s => { s.chars ||= []; s.status ||= 'todo'; }); });
  return p;
}
function demoProject() {
  const p = blankProject();
  p.series = { ...p.series, title: 'The Last Signal', genre: 'sci-fi mystery thriller', look: 'thriller', lookExtra: 'cold winter coastal light, breath vapor',
    logline: 'A night-shift radio operator at a remote lighthouse station receives a distress call in her own voice, sent from three days in the future.',
    notes: 'Slow-burn tension, sparse dialogue, grounded realism, every episode ends on a cliffhanger. Remote North Atlantic island, winter.' };
  const mara = { id: uid(), name: 'Mara Quinn', role: 'protagonist, radio operator', personality: 'guarded, precise, dry humor, haunted by her brother\'s disappearance',
    identity: { age: '34', gender: 'woman', ethnicity: 'Irish', face: 'oval face, pale skin with light freckles, sharp cheekbones, thin lips', hair: 'shoulder-length auburn hair tied in a loose low ponytail', eyes: 'grey-green eyes', build: 'slim, average height', wardrobe: 'worn dark-green wool fisherman sweater, black cargo trousers', marks: 'small scar on her chin' },
    voice: { id: 'bf_emma', speed: 0.95, desc: 'low, calm, slightly husky Irish-accented voice' }, refs: [] };
  const eli = { id: uid(), name: 'Elias Ward', role: 'supply boat captain', personality: 'warm, superstitious, hides something',
    identity: { age: '58', gender: 'man', ethnicity: 'Scottish', face: 'weathered square face, ruddy skin, deep wrinkles', hair: 'short grey hair and a thick grey beard', eyes: 'pale blue eyes', build: 'broad, heavyset', wardrobe: 'yellow oilskin coat over a navy knit sweater, black beanie', marks: '' },
    voice: { id: 'bm_george', speed: 0.9, desc: 'deep gravelly Scottish voice' }, refs: [] };
  p.characters = [mara, eli];
  const room = { id: uid(), name: 'Radio Room', description: 'a cramped radio room at the top of an old stone lighthouse, vintage analog radio equipment, glowing green dials, rain streaking the small window, a single desk lamp' };
  const dock = { id: uid(), name: 'The Dock', description: 'a small concrete pier on a rocky island, crashing grey waves, a rusted crane, the lighthouse looming behind' };
  p.locations = [room, dock];
  const S = (o) => ({ id: uid(), scene: '', loc: '', time: '', type: 'medium shot', move: 'static camera', chars: [], action: '', speaker: '', line: '', emotion: '', sound: '', dur: 6, engine: '', status: 'todo', clip: '', voice: '', audio: 'auto', ...o });
  p.episodes = [{ id: uid(), num: 1, title: 'Static', synopsis: 'On a stormy night shift Mara intercepts a distress call that uses her name, her voice, and a date three days from now.', shots: [
    S({ scene: 'Lighthouse in the storm', loc: dock.id, time: 'night, storm', type: 'extreme wide shot', move: 'slow push-in', action: 'the lighthouse beam sweeps across violent waves under a black sky', sound: 'howling wind, crashing waves' }),
    S({ scene: 'Radio room', loc: room.id, time: 'night', type: 'medium shot', move: 'slow push-in', chars: [mara.id], action: 'Mara sits at the radio desk sipping tea, tuning a dial, bored and tired', sound: 'soft radio static, rain on glass' }),
    S({ scene: 'The call', loc: room.id, time: 'night', type: 'close-up', move: 'static camera', chars: [mara.id], action: 'a crackling voice cuts through the static and Mara freezes, mug halfway to her lips', sound: 'static bursts' }),
    S({ scene: 'The call', loc: room.id, time: 'night', type: 'extreme close-up', move: 'rack focus', action: 'a green radio dial needle trembles at 3.14 MHz', sound: 'distorted voice in static' }),
    S({ scene: 'The call', loc: room.id, time: 'night', type: 'medium close-up', move: 'slow push-in', chars: [mara.id], speaker: mara.id, emotion: 'whispering, disbelief', action: 'Mara leans toward the microphone, pale', line: 'Who is this? How do you know my name?', sound: 'static' })
  ] }];
  return p;
}

/* ---------- boot ---------- */
(async () => {
  try {
    const t = await import('./js/tts.js'); window.__VOICES = t.VOICES;
  } catch (e) { window.__VOICES = [['af_heart', 'Heart']]; }
  try { proj = await db.kvGet('project'); settings = await db.kvGet('settings'); }
  catch (e) { toast('האחסון המקומי לא זמין – הנתונים לא יישמרו'); }
  proj = proj ? migrate(proj) : blankProject();
  settings = { ...blankSettings(), ...(settings || {}) };
  $('#projTitle').textContent = proj.series.title || 'Series Studio';
  route();
})();
