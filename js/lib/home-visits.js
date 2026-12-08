
import { addDays, diffDays, dow, parseTime } from './time.js';
import { clinicRanges, HOME_AREA_IDS, homeAreaGap } from './model.js';
import { isYomTov, ONLINE_MIN_NOTICE_MIN } from './booking.js';

export const HOME = {
  travelMin: 50,      // נסיעה לפני ואחרי, מינימום
  travelPref: 60,     // נסיעה לפני ואחרי, עדיף
  sameArea: 50,       // בין שני ביקורים באותה קבוצת אזורים
  otherArea: 80,      // בין שני ביקורים בקבוצות שונות, או כשהאזור לא ידוע
  firstStart: 570,    // 09:30, תחילת הטיפול הראשון
  earlyStart: 540,    // 09:00, רק ביום עם 3 ביקורי בית
  endBy: 900,         // 15:00, סוף היום כולל החזרה, ביום עם ביקור אחד או שניים
  maxPerDay: 3,
  grid: 15,
};

export const HOME_AREAS = [
  { id: 'jerusalem', label: 'ירושלים ומבשרת ציון' },
  { id: 'modiin', label: 'מודיעין ומודיעין עילית' },
  { id: 'beit-shemesh', label: 'בית שמש' },
  { id: 'moshavim', label: 'המושבים באזור' },
];
export const AREA_IDS = HOME_AREA_IDS;
export const areaLabel = (id) => (HOME_AREAS.find((a) => a.id === id) || {}).label || '';

export const LUNCH_RE = /אוכל|צהר[י]?ים|ארוחה/;
export const isLunch = (title) => LUNCH_RE.test(String(title || ''));

export const areaGap = homeAreaGap;

export function homeProblem(start, len, area, day) {
  const hours = (day.hours || []).filter((r) => r.to > r.from);
  if (!hours.length) return 'closed';
  const events = day.events || [];
  if (events.some((e) => e.allDay || e.durationMin >= 1440)) return 'closed';
  const homes = day.homes || [];
  if (homes.length >= HOME.maxPerDay) return 'full';
  const third = homes.length + 1 === HOME.maxPerDay;
  const open = Math.min(...hours.map((r) => r.from));
  const close = Math.max(...hours.map((r) => r.to));
  if (start < Math.max(open, third ? HOME.earlyStart : HOME.firstStart)) return 'early';
  const end = start + len;
  if (end + HOME.travelMin > (third ? close : Math.min(close, HOME.endBy))) return 'late';
  const away = [start - HOME.travelMin, end + HOME.travelMin];
  if (events.some((e) => e.startMin < away[1] && away[0] < e.startMin + e.durationMin)) return 'event';
  for (const h of homes) {
    const hEnd = h.startMin + h.durationMin;
    const gap = areaGap(h.area, area);
    if (h.startMin < start ? start - hEnd < gap : h.startMin - end < gap) return 'home';
  }
  const buffer = Math.max(0, Number(day.bufferMin) || 0);
  for (const c of day.clinic || []) {
    const cEnd = c.startMin + c.durationMin;
    if (c.startMin < start ? away[0] < cEnd + buffer : c.startMin < away[1]) return 'clinic';
  }
  return null;
}

export function homeStarts(len, area, day) {
  const out = [];
  for (let m = HOME.earlyStart; m + len <= 24 * 60; m += HOME.grid) if (!homeProblem(m, len, area, day)) out.push(m);
  return out;
}

export const homeServiceOf = (services) => (services || []).find((s) => Number(s.travelMin) > 0 && s.kind !== 'product') || null;

export function homeDayOf(open, date) {
  const visits = ((open.home && open.home.visits) || []).filter((v) => v.date === date);
  const busy = (open.busy || []).filter((b) => b && b.date === date);
  const settings = open.settings || {};
  return {
    hours: clinicRanges(settings, dow(date)),
    bufferMin: Number(settings.bufferMin) || 0,
    homes: busy.filter((b) => Number(b.travelMin) > 0).map((b) => ({
      startMin: Number(b.startMin), durationMin: Number(b.durationMin),
      area: (visits.find((v) => Number(v.startMin) === Number(b.startMin)) || {}).area || null,
    })),
    clinic: busy.filter((b) => !(Number(b.travelMin) > 0)).map((b) => ({ startMin: Number(b.startMin), durationMin: Number(b.durationMin) })),
    events: ((open.home && open.home.events) || []).filter((e) => e.date === date)
      .map((e) => ({ startMin: Number(e.startMin), durationMin: Number(e.durationMin), allDay: !!e.allDay })),
  };
}

function slack(start, len, area, homes) {
  let best = Infinity;
  for (const h of homes) {
    const gap = areaGap(h.area, area);
    const s = h.startMin < start ? start - (h.startMin + h.durationMin) - gap : h.startMin - (start + len) - gap;
    best = Math.min(best, s);
  }
  return best;
}

function roomy(start, len, day) {
  const buffer = Math.max(0, Number(day.bufferMin) || 0);
  return (day.clinic || []).every((c) => (c.startMin < start
    ? start - HOME.travelPref >= c.startMin + c.durationMin + buffer
    : c.startMin >= start + len + HOME.travelPref));
}

export function findHomeSlots(open, now, area, f = {}) {
  if (!AREA_IDS.includes(area)) return { error: 'unknown-area' };
  if (!open || !open.home) return { error: 'not-ready' };
  const svc = homeServiceOf(open.services);
  if (!svc) return { error: 'no-home-service' };
  const len = Number(svc.lengthMin) || Number(svc.durationMin) || 90;
  const notice = f.minNoticeMin != null ? Number(f.minNoticeMin) : ONLINE_MIN_NOTICE_MIN;
  const days = Math.min(Number(f.daysAhead) || 42, diffDays(now.today, open.until));
  const lo = f.earliest ? parseTime(f.earliest) : null;
  const hi = f.latest ? parseTime(f.latest) : null;
  const wd = Array.isArray(f.weekdays) && f.weekdays.length ? f.weekdays : null;
  const found = [];
  for (let i = 0; i <= days; i++) {
    const date = addDays(now.today, i);
    if (f.from_date && date < f.from_date) continue;
    if (f.to_date && date > f.to_date) continue;
    if (wd && !wd.includes(dow(date))) continue;
    if (isYomTov(date)) continue;
    const day = homeDayOf(open, date);
    const earliest = now.nowMin + notice - i * 1440;
    const starts = homeStarts(len, area, day).filter((s) => s >= earliest && (lo == null || s >= lo) && (hi == null || s <= hi));
    if (!starts.length) continue;
    const rank = day.homes.some((h) => h.area === area) ? 0 : day.homes.length ? 1 : 2;
    const best = [...starts].sort((a, b) => slack(a, len, area, day.homes) - slack(b, len, area, day.homes)
      || (roomy(b, len, day) ? 1 : 0) - (roomy(a, len, day) ? 1 : 0) || a - b)[0];
    found.push({ date, startMin: best, rank });
  }
  const max = Number(f.max) || 3;
  const slots = found.sort((a, b) => a.rank - b.rank || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).slice(0, max)
    .sort((a, b) => (a.date < b.date ? -1 : 1)).map(({ date, startMin }) => ({ date, startMin }));
  return { serviceId: svc.id, slots };
}

const clean = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
export const HOME_LIMITS = { address: 160, patient: 60, problem: 300 };

export function homeDetails(input, normalizePhone) {
  const area = AREA_IDS.includes(input && input.area) ? input.area : null;
  const address = clean(input && input.address, HOME_LIMITS.address);
  if (!area || address.length < 4) return null;
  const phone = input && input.patient_phone ? (normalizePhone(String(input.patient_phone)) || '') : '';
  return { area, address, patient: clean(input && input.patient_name, HOME_LIMITS.patient), patientPhone: phone, problem: clean(input && input.problem, HOME_LIMITS.problem) };
}

export function homeNote(h) {
  return [
    `ביקור בית · ${areaLabel(h.area)}`,
    `כתובת: ${h.address}`,
    h.patient ? `מטופל/ת: ${h.patient}` : '',
    h.patientPhone ? `טלפון המטופל/ת: ${h.patientPhone.replace(/^\+972/, '0')}` : '',
    h.problem ? `לשים לב: ${h.problem}` : '',
  ].filter(Boolean).join(' · ');
}
