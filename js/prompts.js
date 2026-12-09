// Prompt engine: turns the series bible + locked character identities into
// engine-specific prompts. Consistency comes from repeating the exact same
// identity and look blocks in every shot.

export const LOOKS = {
  prestige: { he: 'דרמה יוקרתית', en: 'shot on ARRI Alexa 35 with 40mm anamorphic lens, shallow depth of field, soft motivated lighting, gentle film grain, muted teal-and-amber color grade, prestige TV drama' },
  noir: { he: 'ניאו-נואר', en: 'neo-noir, high-contrast low-key lighting, wet streets with neon reflections, deep shadows, Cooke anamorphic lens flares, cool cyan and magenta grade' },
  natural: { he: 'ריאליזם טבעי', en: 'naturalistic cinema, handheld camera, natural daylight, 50mm lens, true-to-life skin tones, subtle 16mm grain, documentary realism' },
  epic: { he: 'אפי', en: 'epic large-format cinematography, 65mm, sweeping wide vistas, golden hour backlight, volumetric haze, rich warm grade' },
  thriller: { he: 'מותחן קר', en: 'tense thriller, cold desaturated palette, fluorescent practical lights, slow push-ins, clinical framing, sharp contrast' },
  scifi: { he: 'מדע בדיוני', en: 'grounded science fiction, sleek practical sets, cool blue key light with warm accents, anamorphic, atmospheric haze, high production value' },
  period: { he: 'תקופתי', en: 'period drama, candlelight and window light, painterly composition, soft diffusion, warm earthy palette, Kodak 5219 film look' },
  custom: { he: 'מותאם אישית', en: '' }
};

export const SHOT_TYPES = {
  'extreme wide shot': 'רחב מאוד', 'wide shot': 'רחב', 'medium wide shot': 'בינוני-רחב',
  'medium shot': 'בינוני', 'medium close-up': 'קרוב-בינוני', 'close-up': 'קרוב',
  'extreme close-up': 'קרוב מאוד', 'over-the-shoulder shot': 'מעל הכתף', 'two shot': 'שוט זוגי',
  'point-of-view shot': 'נקודת מבט', 'aerial drone shot': 'רחפן', 'insert shot': 'פרט/אינסרט'
};
export const MOVES = {
  'static camera': 'מצלמה סטטית', 'slow push-in': 'התקרבות איטית', 'slow pull-out': 'התרחקות איטית',
  'tracking shot following the subject': 'מעקב אחרי הדמות', 'handheld': 'כתף', 'slow pan': 'פאן איטי',
  'orbit around the subject': 'סיבוב סביב', 'crane up': 'מנוף למעלה', 'dolly sideways': 'דולי לצד', 'rack focus': 'החלפת פוקוס'
};

export const NEG = 'blurry, low quality, distorted face, deformed hands, extra fingers, extra limbs, morphing, flicker, watermark, logo, text, subtitles, captions, cartoon, CGI look, oversaturated, jpeg artifacts';

const clean = s => (s || '').trim().replace(/\s+/g, ' ').replace(/[.;,\s]+$/, '');
const join = (arr, sep = ', ') => arr.map(clean).filter(Boolean).join(sep);

export function identity(c) {
  if (!c) return '';
  const i = c.identity || {};
  const core = join([i.age && `${i.age}-year-old`, i.ethnicity, i.gender], ' ');
  const parts = join([core, i.face, i.hair, i.eyes, i.build]);
  const wear = clean(i.wardrobe) ? `wearing ${clean(i.wardrobe)}` : '';
  return `${c.name}${parts ? ' (' + parts + (wear ? '; ' + wear : '') + (clean(i.marks) ? '; ' + clean(i.marks) : '') + ')' : ''}`;
}

export function look(series) {
  const base = series.look === 'custom' ? '' : (LOOKS[series.look] || LOOKS.prestige).en;
  return join([base, series.lookExtra]);
}

function ctx(p, ep, shot) {
  const chars = (shot.chars || []).map(id => p.characters.find(c => c.id === id)).filter(Boolean);
  const loc = p.locations.find(l => l.id === shot.loc);
  const speaker = p.characters.find(c => c.id === shot.speaker);
  return { chars, loc, speaker };
}

function setting(loc, shot) {
  return join([loc ? `${loc.name}: ${loc.description}` : '', shot.time]);
}

// Google Flow / Veo 3.x — supports native dialogue + lip sync + ambient sound.
export function veo(p, ep, shot) {
  const { chars, loc, speaker } = ctx(p, ep, shot);
  const lines = [];
  lines.push(`${cap(shot.type || 'medium shot')}, ${shot.move || 'static camera'}.`);
  if (chars.length) lines.push(`Characters: ${chars.map(identity).join('; ')}.`);
  if (clean(shot.action)) lines.push(`Action: ${clean(shot.action)}.`);
  const st = setting(loc, shot); if (st) lines.push(`Setting: ${st}.`);
  lines.push(`Style: ${look(p.series)}, photorealistic, cinematic, ${p.series.aspect === '9:16' ? 'vertical 9:16 framing' : '16:9 widescreen'}.`);
  if (speaker && clean(shot.line)) {
    lines.push(`Dialogue: ${speaker.name} ${clean(shot.emotion) ? '(' + clean(shot.emotion) + ') ' : ''}says: "${clean(shot.line)}"`);
    if (clean(speaker.voice?.desc)) lines.push(`${speaker.name}'s voice: ${clean(speaker.voice.desc)}.`);
  }
  lines.push(`Audio: ${clean(shot.sound) || 'natural ambient sound matching the scene'}. No music.`);
  lines.push('No subtitles, no on-screen text.');
  return lines.join('\n');
}

// Kling — prompt + separate negative prompt; best used as image-to-video with a keyframe.
export function kling(p, ep, shot) {
  const { chars, loc } = ctx(p, ep, shot);
  const prompt = join([
    `${cap(shot.type || 'medium shot')}, ${shot.move || 'static camera'}`,
    chars.map(identity).join('; '),
    clean(shot.action),
    setting(loc, shot),
    look(p.series),
    'photorealistic, natural motion, consistent face'
  ], '. ') + '.';
  return `${prompt}\n\nNegative prompt:\n${NEG}`;
}

// Wan 2.2 (open source, Kaggle/ComfyUI) — detailed English, explicit negative.
export function wan(p, ep, shot) {
  const { chars, loc } = ctx(p, ep, shot);
  const prompt = join([
    `Cinematic ${shot.type || 'medium shot'} with ${shot.move || 'static camera'}`,
    chars.length ? chars.map(identity).join('; ') : '',
    clean(shot.action),
    setting(loc, shot),
    look(p.series),
    'realistic human motion, detailed skin texture, stable identity, high detail, 4k film still quality'
  ], '. ') + '.';
  return `${prompt}\n\nNegative prompt:\n${NEG}, static frame, frozen, slow motion`;
}

// Keyframe (first frame) prompt — use with the character reference images in an image editor
// (Gemini app, Qwen-Image-Edit, FLUX Kontext) then animate it with image-to-video.
export function frame(p, ep, shot) {
  const { chars, loc } = ctx(p, ep, shot);
  const ref = chars.length ? `Using the attached reference image${chars.length > 1 ? 's' : ''} of ${chars.map(c => c.name).join(' and ')}, keep the exact same face, hair and outfit. ` : '';
  return ref + join([
    `Create a photorealistic cinematic film still, ${shot.type || 'medium shot'}`,
    chars.map(identity).join('; '),
    clean(shot.action) && `captured mid-moment: ${clean(shot.action)}`,
    setting(loc, shot),
    look(p.series),
    p.series.aspect === '9:16' ? 'vertical 9:16 aspect ratio' : '16:9 aspect ratio',
    'no text, no watermark'
  ], '. ') + '.';
}

// Character sheet — generate once, reuse as the reference for every shot.
export function sheet(p, c) {
  return join([
    `Professional character reference sheet for a live-action film, photorealistic`,
    `the same person shown four times on a neutral light-grey studio background: front view, three-quarter view, side profile and full body`,
    identity(c),
    `consistent face and outfit in every view, soft even studio lighting, sharp focus, high detail skin texture, 85mm lens`,
    'no text, no labels, no watermark'
  ], '. ') + '.';
}

export function locationPlate(p, l) {
  return join([`Photorealistic cinematic establishing shot of ${l.name}`, l.description, 'no people', look(p.series), p.series.aspect === '9:16' ? 'vertical 9:16' : '16:9 widescreen', 'no text'], '. ') + '.';
}

export function forEngine(engine, p, ep, shot) {
  if (engine === 'kling') return kling(p, ep, shot);
  if (engine === 'wan') return wan(p, ep, shot);
  return veo(p, ep, shot);
}

function cap(s) { s = clean(s); return s.charAt(0).toUpperCase() + s.slice(1); }

// YouTube metadata for an episode.
export function youtube(p, ep) {
  const tags = [p.series.title, p.series.genre, 'AI film', 'AI series', 'cinematic', 'short film'].filter(Boolean);
  return `Title:\n${p.series.title} — Episode ${ep.num}: ${ep.title}\n\nDescription:\n${clean(ep.synopsis)}\n\n${clean(p.series.logline)}\n\nThis series is created with AI-assisted tools.\n\nTags:\n${tags.join(', ')}`;
}
