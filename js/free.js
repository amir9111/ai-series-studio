// Free tool directory. Allowances are from public reports, Dec 2026 — they change often.
export const CREDITS = [
  { id: 'flow', name: 'Google Flow (Veo 3.1)', url: 'https://labs.google/fx/tools/flow', allow: '~50 קרדיטים ביום: כ-5 קליפים ב-Veo Lite או 2 ב-Veo Fast, כולל קול וסנכרון שפתיים', clips: 5, reset: 'יומי' },
  { id: 'kling', name: 'Kling AI', url: 'https://klingai.com', allow: '~66 קרדיטים ביום לפי דיווחים (המספר המדויק מופיע בחשבון)', clips: 3, reset: 'יומי' },
  { id: 'kaggle', name: 'Kaggle GPU (Wan 2.2)', url: 'https://www.kaggle.com/code', allow: '~30 שעות GPU בשבוע (2×T4), עד 12 שעות לסשן – בלי מכסת קליפים', clips: 40, reset: 'שבועי' },
  { id: 'vidu', name: 'Vidu', url: 'https://www.vidu.com', allow: 'מכסה חינמית קטנה; הדיווחים סותרים. בלי שימוש מסחרי בתוכנית החינמית', clips: 2, reset: 'משתנה' }
];

export const FREE = [
  { title: 'וידאו', note: 'הכי איכותי בחינם: Veo ב-Flow לשוטים עם דיאלוג. בלי הגבלה: Wan 2.2 בקאגל.', items: [
    { name: 'Google Flow – Veo 3.1', url: 'https://labs.google/fx/tools/flow', free: 'קרדיטים יומיים, וידאו+קול+שפתיים', use: 'שוטים עם דיאלוג, פרומפט "Veo"' },
    { name: 'Kling AI', url: 'https://klingai.com', free: 'קרדיטים יומיים קטנים', use: 'image-to-video מפריים פתיחה, פרומפט "Kling"' },
    { name: 'Wan 2.2 (קוד פתוח, Apache-2.0)', url: 'https://github.com/Wan-Video/Wan2.2', free: 'חינם ללא הגבלה על GPU חינמי (קאגל)', use: 'שוטים ללא דיאלוג, פרומפט "Wan 2.2"' },
    { name: 'Hailuo (MiniMax)', url: 'https://hailuoai.video', free: 'חבילת הצטרפות חד-פעמית בלבד', use: 'שוטים קשים במיוחד, במשורה' }
  ] },
  { title: 'תמונות ועקביות דמויות', note: 'צור גיליון דמות פעם אחת והשתמש בו כרפרנס בכל פריים.', items: [
    { name: 'אפליקציית Gemini (Nano Banana)', url: 'https://gemini.google.com', free: 'יצירה ועריכת תמונות באפליקציה (ה-API כבר לא חינמי)', use: 'גיליונות דמות ופריימי פתיחה עם רפרנס' },
    { name: 'Qwen-Image-Edit-2511 (קוד פתוח)', url: 'https://huggingface.co/Qwen/Qwen-Image-Edit-2511', free: 'חינם; Spaces בהאגינגפייס או קאגל', use: 'פריימים עם כמה דמויות, פחות "סחף פנים"' },
    { name: 'FLUX.1 Kontext [dev]', url: 'https://huggingface.co/black-forest-labs/FLUX.1-Kontext-dev', free: 'משקלים פתוחים (רישיון לא-מסחרי)', use: 'עריכה שמשמרת זהות' }
  ] },
  { title: 'כתיבה (AI)', note: 'מפתח חינמי בלי כרטיס אשראי, מוזן בהגדרות.', items: [
    { name: 'Google AI Studio – Gemini 2.5 Flash', url: 'https://aistudio.google.com/apikey', free: 'שכבה חינמית לטקסט (המכסות הוקטנו ב-2026)', use: 'כתיבת רשימות שוטים' },
    { name: 'Groq – gpt-oss-120b', url: 'https://console.groq.com/keys', free: '~1,000 בקשות ביום', use: 'חלופה מהירה' },
    { name: 'OpenRouter – מודלים :free', url: 'https://openrouter.ai/models?q=free', free: '~50 בקשות ביום', use: 'גיבוי' }
  ] },
  { title: 'קול, סאונד ומוזיקה', note: 'Kokoro רץ בתוך הסטודיו. שיבוט קול דורש GPU (קאגל).', items: [
    { name: 'Kokoro-82M (בתוך הסטודיו)', url: 'https://huggingface.co/hexgrad/Kokoro-82M', free: 'ללא הגבלה, Apache-2.0', use: 'קולות אנגלית לדיאלוג' },
    { name: 'IndexTTS-2.5 / Qwen3-TTS', url: 'https://huggingface.co/Qwen', free: 'קוד פתוח, שיבוט קול ורגש', use: 'קול ייחודי קבוע לדמות (בקאגל)' },
    { name: 'YouTube Audio Library', url: 'https://studio.youtube.com', free: 'מוזיקה ואפקטים בלי זכויות', use: 'פסקול' },
    { name: 'ACE-Step (קוד פתוח)', url: 'https://github.com/ace-step/ACE-Step', free: 'יצירת מוזיקה מקורית', use: 'פתיח קבוע לסדרה (בקאגל)' }
  ] },
  { title: 'גימור והעלאה', note: '', items: [
    { name: 'SeedVR2 (Apache-2.0)', url: 'https://github.com/ByteDance-Seed/SeedVR', free: 'אפסקייל וידאו עם עקביות בין פריימים', use: 'שדרוג ל-4K בקאגל' },
    { name: 'Real-ESRGAN', url: 'https://github.com/xinntao/Real-ESRGAN', free: 'אפסקייל מהיר וקל', use: 'חלופה מהירה ל-SeedVR2' },
    { name: 'CapCut / DaVinci Resolve', url: 'https://www.blackmagicdesign.com/products/davinciresolve', free: 'עורכי וידאו חינמיים', use: 'מוזיקה, צבע ועריכה עדינה אחרי ההרכבה' },
    { name: 'YouTube Studio', url: 'https://studio.youtube.com', free: 'אחסון והפצה', use: 'העלאת MP4 + SRT; סמן תוכן סינתטי' }
  ] }
];
