
import { addDays, diffDays, dow, fmtDateLong, fmtTime } from './time.js';
import { isYomTov } from './booking.js';

export const STATUS = {
  pending: { label: 'ממתין לאישור', short: 'ממתין' },
  booked: { label: 'נקבע', short: 'נקבע' },
  confirmed: { label: 'אישר/ה הגעה', short: 'אישר/ה' },
  arrived: { label: 'הגיע/ה', short: 'הגיע/ה' },
  paid: { label: 'שולם', short: 'שולם' },
  free: { label: 'ללא תשלום', short: 'ללא תשלום' },
  cancelled: { label: 'בוטל', short: 'בוטל' },
  noshow: { label: 'לא הגיע/ה', short: 'לא הגיע/ה' },
};

export const FREE_REASONS = {
  soldier: 'חייל/ת',
  family: 'משפחה',
  other: 'אחר',
};

export const isClosed = (a) => a.status === 'paid' || a.status === 'free';

export const isVisit = (a) => a.status === 'arrived' || a.status === 'paid' || a.status === 'free';

export const awaitsPayment = (a) => a.status === 'booked' || a.status === 'confirmed' || a.status === 'arrived';

export function freeValue(a) {
  if (a.status !== 'free') return 0;
  return (a.items || []).reduce((s, it) => s + (Number(it.listPrice) || Number(it.price) || 0), 0);
}

export const isActive = (a) => a.status !== 'cancelled';

export const CANCELLED_BY = {
  client: 'הלקוח/ה',
  link: 'דרך הקישור',
  owner: 'העסק',
};

export const apptEnd = (a) => a.startMin + a.durationMin;

export function apptTotal(a) {
  return (a.items || []).reduce((s, it) => s + (Number(it.price) || 0), 0);
}

export const QTY_MAX = 99;
export const isProductItem = (it) => !!it && it.kind === 'product';
const money2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const qtyOf = (it) => Math.max(1, Math.round(Number(it && it.qty) || 1));
export const unitPriceOf = (it) => (it && it.unitPrice != null ? money2(it.unitPrice) : money2((Number(it && it.price) || 0) / qtyOf(it)));

export function productItem(svc, qty = 1) {
  const unit = money2(svc.price);
  return withQty({
    serviceId: svc.id, kind: 'product', name: svc.name, shortName: svc.shortName || '', color: svc.color,
    unitPrice: unit, listPrice: unit, durationMin: 0,
  }, qty);
}

export function withQty(it, qty) {
  const q = Math.min(QTY_MAX, Math.max(1, Math.round(Number(qty) || 1)));
  const unit = unitPriceOf(it);
  return { ...it, qty: q, unitPrice: unit, price: money2(unit * q) };
}

export function withUnitPrice(it, unit) {
  const u = money2(Math.max(0, Number(unit) || 0));
  return { ...it, unitPrice: u, price: money2(u * qtyOf(it)) };
}

export function addProduct(items, svc) {
  const list = items || [];
  const i = list.findIndex((it) => isProductItem(it) && it.serviceId === svc.id);
  if (i < 0) return [...list, productItem(svc)];
  return list.map((it, k) => (k === i ? withQty(it, qtyOf(it) + 1) : it));
}

export const itemLabel = (it) => `${(it && it.name) || ''}${qtyOf(it) > 1 ? ' × ' + qtyOf(it) : ''}`;

export function paidAmount(a) {
  if (a.status !== 'paid') return 0;
  const p = a.payment;
  if (!p) return apptTotal(a);
  return (Number(p.amount) || 0) + (Number(p.tip) || 0);
}

export function lastNextStep(clientAppts, today) {
  let best = null;
  for (const a of clientAppts) {
    if (!isActive(a) || a.status === 'noshow' || a.date > today) continue;
    if (!best || a.date > best.date || (a.date === best.date && a.startMin > best.startMin)) best = a;
  }
  const text = best && String(best.nextStep || '').trim();
  return text ? { text, date: best.date } : null;
}

export function returnWeeksOf(client, settings) {
  return Number(client && client.returnWeeks) || Number(settings && settings.returnWeeks) || 4;
}

export function visitSummary(appts, today = null, { skip = null } = {}) {
  const visits = (appts || [])
    .filter((a) => isVisit(a) && (!today || a.date <= today))
    .slice()
    .sort((a, b) => (a.date === b.date ? a.startMin - b.startMin : a.date < b.date ? -1 : 1));
  const map = new Map();
  for (const a of visits) {
    for (const it of a.items || []) {
      if (skip && skip(it)) continue;
      const key = it.serviceId || `name:${it.name}`;
      const row = map.get(key) || { key, name: it.name, count: 0, lastDate: a.date };
      row.count += 1;
      row.name = it.name;
      row.lastDate = a.date;
      map.set(key, row);
    }
  }
  return [...map.values()].sort((x, y) => y.count - x.count || x.name.localeCompare(y.name, 'he'));
}

export const canSendMarketing = (client) => !!client && !client.deletedAt && !client.marketingOptOut;

export const canSendService = (client) => !!client && !client.deletedAt;

export const FUTURE_STATUSES = ['pending', 'booked', 'confirmed'];
export const nextApptLine = (a) => `התור הבא כבר ביומן: ${fmtDateLong(a.date)}, ${fmtTime(a.startMin)}`;
export function futureAppts(appts, clients, after, { exceptId = null } = {}) {
  const list = clients instanceof Map ? [...clients.values()] : Array.isArray(clients) ? clients : Object.values(clients || {});
  const phoneOfId = new Map();
  const idsByPhone = new Map();
  for (const c of list) {
    if (!c || !c.id) continue;
    const p = normalizePhone(c.phone);
    if (!p) continue;
    phoneOfId.set(c.id, p);
    if (!idsByPhone.has(p)) idsByPhone.set(p, new Set());
    idsByPhone.get(p).add(c.id);
  }
  const later = (a) => a.date > after.date || (a.date === after.date && Number(a.startMin) > after.min);
  const best = new Map();
  for (const a of appts || []) {
    if (!a || !a.clientId || a.id === exceptId || !FUTURE_STATUSES.includes(a.status) || !later(a)) continue;
    const b = best.get(a.clientId);
    if (!b || a.date < b.date || (a.date === b.date && a.startMin < b.startMin)) best.set(a.clientId, a);
  }
  const earliest = (ids) => {
    let out = null;
    for (const id of ids) {
      const a = best.get(id);
      if (a && (!out || a.date < out.date || (a.date === out.date && a.startMin < out.startMin))) out = a;
    }
    return out;
  };
  return {
    nextFor: (clientId) => {
      const p = phoneOfId.get(clientId);
      return earliest(p ? [clientId, ...idsByPhone.get(p)] : [clientId]);
    },
    hasPhone: (phone) => {
      const p = normalizePhone(phone);
      return !!p && !!idsByPhone.get(p) && !!earliest(idsByPhone.get(p));
    },
  };
}

export function needsNextAppointment(appts, clientsById, today, settings) {
  const get = (id) => (clientsById instanceof Map ? clientsById.get(id) : clientsById[id]);
  const byClient = new Map();
  for (const a of appts) {
    if (!a.clientId) continue;
    if (!byClient.has(a.clientId)) byClient.set(a.clientId, []);
    byClient.get(a.clientId).push(a);
  }
  const out = [];
  const future = futureAppts(appts, clientsById, { date: today, min: -1 });
  for (const [clientId, list] of byClient) {
    const c = get(clientId);
    if (!c || c.deletedAt) continue;
    if (future.nextFor(clientId)) continue;
    let last = null;
    for (const a of list) {
      if (!isVisit(a) || a.date > today) continue;
      if (!last || a.date > last.date || (a.date === last.date && a.startMin > last.startMin)) last = a;
    }
    if (!last || last.noFollowUp) continue;
    const weeks = returnWeeksOf(c, settings);
    const daysSince = diffDays(last.date, today);
    if (daysSince > Math.max(56, weeks * 7 + 28)) continue;
    out.push({
      clientId,
      lastVisit: last,
      daysSince,
      returnWeeks: weeks,
      dueInDays: weeks * 7 - daysSince,
      overdue: daysSince >= weeks * 7,
    });
  }
  return out.sort((x, y) => {
    const xt = x.daysSince === 0 ? 0 : 1;
    const yt = y.daysSince === 0 ? 0 : 1;
    return xt - yt || x.dueInDays - y.dueInDays || (x.clientId < y.clientId ? -1 : 1);
  });
}

export function apptDiscount(a) {
  return (a.items || []).reduce((s, it) => s + itemDiscount(it).amount, 0);
}

export function itemDiscount(it) {
  const unitList = Number(it && it.listPrice);
  if (!(unitList > 0)) return { list: null, amount: 0, pct: 0 };
  const list = Math.round(unitList * Math.max(1, Math.round(Number(it.qty) || 1)) * 100) / 100;
  const price = Number(it.price) || 0;
  if (!(list > price)) return { list, amount: 0, pct: 0 };
  const amount = Math.round((list - price) * 100) / 100;
  return { list, amount, pct: Math.round((amount / list) * 10000) / 100 };
}

export const fmtPct = (n) => `${String(Math.round((Number(n) || 0) * 100) / 100)}%`;

export const CALL_DAYS_DEFAULT = 2;

export function callReminderOn(a, client) {
  if (a && a.callReminder != null) return !!a.callReminder;
  return !!(client && client.callBefore);
}
export function callDaysOf(a) {
  const n = a ? a.callDaysBefore : null;
  return n == null || n === '' || !Number.isFinite(Number(n)) ? CALL_DAYS_DEFAULT : Number(n);
}

export function callDate(a) {
  let d = addDays(a.date, -callDaysOf(a));
  while (dow(d) === 6 || isYomTov(d)) d = addDays(d, -1);
  return d;
}

export function callsDue(appts, clientsById, today, tomorrow, nowMinutes) {
  const get = (id) => (clientsById instanceof Map ? clientsById.get(id) : clientsById[id]);
  return appts
    .filter((a) => {
      if (a.calledAt || !['booked', 'confirmed', 'pending'].includes(a.status)) return false;
      if (!callReminderOn(a, get(a.clientId))) return false;
      if (a.date < today || (a.date === today && a.startMin <= nowMinutes)) return false;
      return callDate(a) <= today;
    })
    .sort((x, y) => (x.date === y.date ? x.startMin - y.startMin : x.date < y.date ? -1 : 1));
}

export function itemsDuration(items) {
  return (items || []).reduce((s, it) => s + (Number(it.durationMin) || 0), 0);
}

export function apptTitle(a) {
  const names = (a.items || []).map((it) => it.name);
  return names.join(' + ') || 'תור';
}

export function rangesOverlap(aStart, aDur, bStart, bDur) {
  return aStart < bStart + bDur && bStart < aStart + aDur;
}

export function apptTravel(a) {
  if (!a) return 0;
  return Math.max(0, Number(a.travelMin) || 0, ...(a.items || []).map((it) => Number(it && it.travelMin) || 0));
}

export const HOME_AREA_IDS = ['jerusalem', 'modiin', 'beit-shemesh', 'moshavim'];
export const homeAreaGap = (a, b) => (a && a === b && HOME_AREA_IDS.includes(a) ? 50 : 80);
const homeAreaOf = (a) => (a && a.homeVisit && a.homeVisit.area) || null;

export function findConflicts(cand, appts, blockInstances, opt = {}) {
  const out = [];
  const buffer = Math.max(0, Number(opt.bufferMin) || 0);
  const candEnd = cand.startMin + cand.durationMin;
  const tC = apptTravel(cand);
  const cFrom = cand.startMin - tC;
  const cTo = candEnd + tC;
  for (const a of appts) {
    if (a.date !== cand.date || !isActive(a) || a.id === opt.ignoreApptId) continue;
    const tA = apptTravel(a);
    const aFrom = a.startMin - tA;
    const aTo = a.startMin + a.durationMin + tA;
    const real = rangesOverlap(cand.startMin, cand.durationMin, a.startMin, a.durationMin);
    if (!real && tA > 0 && tC > 0) {
      const gap = cand.startMin >= a.startMin + a.durationMin ? cand.startMin - (a.startMin + a.durationMin) : a.startMin - candEnd;
      if (gap < homeAreaGap(homeAreaOf(cand), homeAreaOf(a))) out.push({ type: 'appointment', startMin: aFrom, durationMin: aTo - aFrom, travel: true, ref: a });
      continue;
    }
    if (real || (cFrom < aTo && aFrom < cTo)) {
      out.push(!real && tA > 0
        ? { type: 'appointment', startMin: aFrom, durationMin: aTo - aFrom, travel: true, ref: a }
        : { type: 'appointment', startMin: a.startMin, durationMin: a.durationMin, ref: a });
    } else if (buffer > 0) {
      const candLater = cFrom >= aTo;
      const gap = candLater ? cFrom - aTo : aFrom - cTo;
      const need = (candLater ? tA : tC) > 0 ? 0 : buffer;
      if (gap < need) {
        out.push({ type: 'buffer', startMin: a.startMin, durationMin: a.durationMin, gapMin: gap, ref: a });
      }
    }
  }
  for (const b of blockInstances) {
    if (b.date !== cand.date || b.blockId === opt.ignoreBlockId) continue;
    if (rangesOverlap(cand.startMin, cand.durationMin, b.startMin, b.durationMin)) {
      out.push({ type: 'block', startMin: b.startMin, durationMin: b.durationMin, ref: b });
    }
  }
  return out.sort((x, y) => x.startMin - y.startMin);
}

export function isPast(a, today, nowMinutes) {
  const d = diffDays(a.date, today);
  if (d > 0) return true;
  if (d < 0) return false;
  return apptEnd(a) <= nowMinutes;
}

export function apptVisual(a, today, nowMinutes, isNewClient) {
  const past = isPast(a, today, nowMinutes);
  let tone = 'color';
  if (a.status === 'paid' || a.status === 'free') tone = 'paid';
  else if (a.status === 'pending') tone = 'pending';
  else if (a.status === 'noshow') tone = 'noshow';
  return {
    tone,
    free: a.status === 'free',
    unpaid: past && awaitsPayment(a),
    thumb: a.status === 'confirmed',
    star: !!isNewClient,
  };
}

export function firstVisitIds(allAppts) {
  const first = new Map();
  for (const a of allAppts) {
    if (!isActive(a) || !a.clientId) continue;
    const cur = first.get(a.clientId);
    if (!cur || a.date < cur.date || (a.date === cur.date && a.startMin < cur.startMin)) first.set(a.clientId, a);
  }
  return new Set([...first.values()].map((a) => a.id));
}

export function normalizePhone(raw) {
  let s = String(raw || '').replace(/[^\d+]/g, '');
  if (!s) return null;
  if (s.startsWith('00')) s = '+' + s.slice(2);
  if (s.startsWith('+972') || s.startsWith('972')) s = '0' + s.slice(s.startsWith('+') ? 4 : 3).replace(/^0/, '');
  else if (s.startsWith('+')) return /^\+\d{8,15}$/.test(s) ? s : null;
  if (!/^0\d{8,9}$/.test(s)) return null;
  return '+972' + s.slice(1);
}

export function isMobilePhone(raw) {
  return /^\+9725\d{8}$/.test(normalizePhone(raw) || '');
}

const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const monthDays = (m, y) => (m === 2 ? (y == null || isLeap(y) ? 29 : 28) : [4, 6, 9, 11].includes(m) ? 30 : 31);
const p2 = (n) => String(n).padStart(2, '0');

export function birthParts(v) {
  const s = String(v || '');
  const full = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const short = /^--(\d{2})-(\d{2})$/.exec(s);
  if (!full && !short) return null;
  const y = full ? Number(full[1]) : null;
  const m = Number(full ? full[2] : short[1]);
  const d = Number(full ? full[3] : short[2]);
  if (m < 1 || m > 12 || d < 1 || d > monthDays(m, y)) return null;
  return { y, m, d };
}

export function birthFromParts({ d, m, y } = {}, today = null) {
  const num = (x) => (x === '' || x == null ? null : Number(x));
  const D = num(d); const M = num(m); const Y = num(y);
  if (D == null && M == null && Y == null) return { value: null, error: null };
  if (D == null || M == null) return { value: null, error: 'partial' };
  const value = Y == null ? `--${p2(M)}-${p2(D)}` : `${Y}-${p2(M)}-${p2(D)}`;
  if (!birthParts(value)) return { value: null, error: 'invalid' };
  if (Y != null && today && value > today) return { value: null, error: 'future' };
  return { value, error: null };
}

export function fmtBirth(v) {
  const b = birthParts(v);
  if (!b) return '';
  return `${p2(b.d)}/${p2(b.m)}${b.y != null ? '/' + b.y : ''}`;
}

export function formatPhone(intl) {
  if (!intl) return '';
  if (!intl.startsWith('+972')) return intl;
  const local = '0' + intl.slice(4);
  return local.length === 10 ? `${local.slice(0, 3)}-${local.slice(3)}` : `${local.slice(0, 2)}-${local.slice(2)}`;
}

export function textOn(hex) {
  const h = String(hex || '').replace('#', '');
  if (h.length !== 6) return '#3A3026';
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.58 ? '#3A3026' : '#FFFFFF';
}

export function validateAppointment(a) {
  const errs = [];
  if (!a.clientId) errs.push('חסר שם של לקוח/ה');
  if (!a.items || !a.items.length) errs.push('צריך לבחור טיפול אחד לפחות');
  if (!(a.durationMin > 0)) errs.push('חסר משך הזמן');
  if (a.startMin == null || a.startMin < 0 || a.startMin >= 1440) errs.push('חסרה שעת התחלה');
  if (a.startMin != null && a.durationMin > 0 && a.startMin + a.durationMin > 1440) errs.push('התור נגמר אחרי חצות');
  if (a.forName != null && (typeof a.forName !== 'string' || a.forName.trim().length > FOR_MAX)) errs.push(`בשדה "עבור" עד ${FOR_MAX} תווים`);
  return errs;
}

export const FOR_MAX = 40;
export const forNameOf = (a) => String((a && a.forName) || '').replace(/\s+/g, ' ').trim();
export const forLine = (a) => { const f = forNameOf(a); return f ? 'עבור ' + f : ''; };
export const whoOf = (name, a) => { const f = forLine(a); return f ? `${name} · ${f}` : String(name || ''); };
export const lacksLastName = (c) => String((c && c.name) || '').trim().split(/\s+/).filter(Boolean).length === 1;
export const noFamilyLabel = (n) => (n === 1 ? 'כרטיס אחד בלי שם משפחה' : `${n} כרטיסים בלי שם משפחה`);
export function nameParts(full) {
  const w = String(full || '').trim().split(/\s+/).filter(Boolean);
  return w.length <= 1 ? w : [w[0], w.slice(1).join(' ')];
}

export function validateBlock(b) {
  const errs = [];
  if (!String(b.title || '').trim()) errs.push('חסר שם לאירוע');
  if (!b.allDay) {
    if (!(b.durationMin > 0)) errs.push('חסר משך הזמן');
    if (b.startMin + b.durationMin > 1440) errs.push('האירוע נגמר אחרי חצות');
  }
  if (b.until && diffDays(b.date, b.until) < 0) errs.push('תאריך הסיום לפני ההתחלה');
  return errs;
}

export function clinicRanges(settings, dayOfWeek) {
  const h = settings && settings.clinicHours;
  const list = (h && (h[dayOfWeek] || h[String(dayOfWeek)])) || [];
  return list.filter((r) => r.to > r.from).sort((a, b) => a.from - b.from);
}

export function isClinicTime(settings, dayOfWeek, startMin, durationMin = 1) {
  return clinicRanges(settings, dayOfWeek).some((r) => startMin >= r.from && startMin + durationMin <= r.to);
}

export function gridRange(settings, events) {
  let from = settings.dayStartMin;
  let to = settings.dayEndMin;
  for (const e of events) {
    if (e.allDay) continue;
    from = Math.min(from, Math.floor(e.startMin / 60) * 60);
    to = Math.max(to, Math.min(1440, Math.ceil((e.startMin + e.durationMin) / 60) * 60));
  }
  return { from: Math.max(0, from), to };
}
