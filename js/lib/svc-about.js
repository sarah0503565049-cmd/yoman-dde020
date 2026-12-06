
export const ABOUT_MAX = 4000;        // תווים בתיאור
export const PRICE_NOTE_MAX = 160;    // תווים בהערת המחיר
export const IMAGE_MAX = 400000;      // תווים ב-data URL (תמונה של 400 על 400 יוצאת בערך 40 אלף)
export const IMAGE_SIDE = 400;        // פיקסלים: ריבוע, כי בדף היא עיגול (עד 120 נקודות, פי שניים במסך חד)
const HEADING_MAX = 32;

const IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export function safeImage(src) {
  const s = typeof src === 'string' ? src.trim() : '';
  return s && s.length <= IMAGE_MAX && IMAGE_RE.test(s) ? s : null;
}

export function isHeadingLine(line) {
  const t = String(line || '').trim();
  return !!t && t.length <= HEADING_MAX && !/[.,:;!?…)"׳״'-]$/.test(t);
}

export function aboutParts(text) {
  const lines = String(text || '').slice(0, ABOUT_MAX).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return null;
  const intro = [];
  const details = [];
  for (const l of lines) {
    if (isHeadingLine(l) && (details.length || intro.length)) details.push({ title: l, paras: [] });
    else if (details.length) details[details.length - 1].paras.push(l);
    else intro.push(l);
  }
  const out = details.filter((d) => d.paras.length);
  const loose = details.filter((d) => !d.paras.length).map((d) => ({ title: null, paras: [d.title] }));
  return { intro, details: [...out, ...loose] };
}

export function priceNoteOf(svc) {
  const t = String((svc && svc.priceNote) || '').replace(/\s+/g, ' ').trim().slice(0, PRICE_NOTE_MAX);
  return t || null;
}

export function svcContent(svc, base = {}) {
  const b = base || {};
  const img = safeImage(svc && svc.image);
  const parts = aboutParts(svc && svc.about);
  const name = String((svc && svc.name) || '').trim();
  if (parts && name && parts.intro[0] === name) parts.intro.shift();
  return {
    ...b,
    image: img ? { src: img } : b.image || null,
    ...(parts ? { intro: parts.intro, line: null, details: parts.details } : {}),
    priceNote: priceNoteOf(svc),
  };
}
