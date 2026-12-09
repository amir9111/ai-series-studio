// AI writers' room. Uses the user's own free API key, called directly from the browser.
// Keys stay on this device. Manual mode works with any free chat (no key at all).
import { identity, SHOT_TYPES, MOVES } from './prompts.js';

export const PROVIDERS = {
  gemini: { name: 'Google Gemini (AI Studio)', model: 'gemini-2.5-flash', keyUrl: 'https://aistudio.google.com/apikey' },
  groq: { name: 'Groq', model: 'openai/gpt-oss-120b', keyUrl: 'https://console.groq.com/keys' },
  openrouter: { name: 'OpenRouter (מודלים :free)', model: 'deepseek/deepseek-chat-v3-0324:free', keyUrl: 'https://openrouter.ai/keys' }
};

export function episodeBrief(p, ep, opts) {
  const cast = p.characters.map(c => `- ${identity(c)}. Role: ${c.role || 'n/a'}. Personality: ${c.personality || 'n/a'}. ID: ${c.id}`).join('\n') || '- (no characters yet — invent none; describe environments only)';
  const locs = p.locations.map(l => `- ${l.name}: ${l.description}. ID: ${l.id}`).join('\n') || '- (none defined — you may set scenes freely)';
  const prev = p.episodes.filter(e => e.num < ep.num).sort((a, b) => a.num - b.num).map(e => `Ep ${e.num} "${e.title}": ${e.synopsis}`).join('\n') || 'This is the first episode.';
  return `You are the head writer and director of a live-action, photorealistic AI-generated series.
Write episode ${ep.num} as a precise SHOT LIST for AI video generation.

SERIES: ${p.series.title || 'Untitled'}
GENRE: ${p.series.genre || 'drama'}
LOGLINE: ${p.series.logline || ''}
TONE / NOTES: ${p.series.notes || ''}
FORMAT: ${p.series.aspect === '9:16' ? 'vertical short-form episodes' : 'widescreen episodes'}, target length about ${opts.minutes} minute(s).

CAST (use only these characters, refer to them by ID):
${cast}

LOCATIONS (prefer these, by ID):
${locs}

PREVIOUS EPISODES:
${prev}

THIS EPISODE: ${ep.title ? '"' + ep.title + '". ' : ''}${ep.synopsis || 'Continue the story with a strong hook and a cliffhanger.'}

RULES FOR AI VIDEO:
- Every shot is ONE continuous 4-8 second clip. Total shots about ${Math.max(4, Math.round(opts.minutes * 60 / 6))}.
- One clear, physically simple action per shot. No crowds, no complex choreography, no text on screens.
- Dialogue: at most ONE short spoken line per shot (max 15 words), by one character, in English.
- Vary shot sizes like a real editor: establish wide, then medium, close-ups for emotion.
- Open with a hook in the first 3 shots; end on a cliffhanger.
- shot "type" must be one of: ${Object.keys(SHOT_TYPES).join(' | ')}
- shot "move" must be one of: ${Object.keys(MOVES).join(' | ')}

Return ONLY valid JSON, no markdown, in exactly this shape:
{"title":"episode title","synopsis":"2-3 sentence synopsis","shots":[{"scene":"short scene heading","loc":"location ID or empty","time":"e.g. night, rain","type":"medium shot","move":"slow push-in","chars":["character IDs in frame"],"action":"what visibly happens","speaker":"character ID or empty","line":"spoken line or empty","emotion":"how it is said","sound":"ambient sound","dur":6}]}`;
}

export function parseJSON(text) {
  let t = String(text || '').trim();
  t = t.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('לא נמצא JSON בתשובה');
  return JSON.parse(t.slice(a, b + 1));
}

export async function ask(settings, prompt) {
  const prov = settings.provider || 'gemini';
  const key = (settings.keys || {})[prov];
  if (!key) throw new Error('חסר מפתח API – הוסף אותו במסך ההגדרות, או השתמש במצב ידני');
  const model = (settings.models || {})[prov] || PROVIDERS[prov].model;
  if (prov === 'gemini') {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.9 } })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error?.message || `שגיאה ${r.status}`);
    return j.candidates?.[0]?.content?.parts?.map(x => x.text).join('') || '';
  }
  const url = prov === 'groq' ? 'https://api.groq.com/openai/v1/chat/completions' : 'https://openrouter.ai/api/v1/chat/completions';
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, temperature: 0.9, messages: [{ role: 'user', content: prompt }] })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || `שגיאה ${r.status}`);
  return j.choices?.[0]?.message?.content || '';
}

// Normalise an AI shot list into the studio's shot objects.
export function toShots(p, data, uid) {
  const charIds = new Set(p.characters.map(c => c.id));
  const byName = n => p.characters.find(c => c.name.toLowerCase() === String(n || '').toLowerCase())?.id;
  const locIds = new Set(p.locations.map(l => l.id));
  const locByName = n => p.locations.find(l => l.name.toLowerCase() === String(n || '').toLowerCase())?.id;
  const fixC = x => charIds.has(x) ? x : byName(x) || '';
  return (data.shots || []).map(s => ({
    id: uid(),
    scene: String(s.scene || ''),
    loc: locIds.has(s.loc) ? s.loc : locByName(s.loc) || '',
    time: String(s.time || ''),
    type: SHOT_TYPES[s.type] ? s.type : 'medium shot',
    move: MOVES[s.move] ? s.move : 'static camera',
    chars: (Array.isArray(s.chars) ? s.chars : []).map(fixC).filter(Boolean),
    action: String(s.action || ''),
    speaker: fixC(s.speaker),
    line: String(s.line || ''),
    emotion: String(s.emotion || ''),
    sound: String(s.sound || ''),
    dur: Math.min(10, Math.max(3, Number(s.dur) || 6)),
    engine: '', status: 'todo', clip: '', voice: '', audio: 'auto'
  }));
}
