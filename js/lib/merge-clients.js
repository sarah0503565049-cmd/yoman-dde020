
import { mergeMsgs } from './outbox.js';
import { genderOfName } from './gender.js';
import { cleanName } from './booking.js';
import { isPast, paidAmount } from './model.js';

export const OPEN_STATUSES = ['pending', 'booked', 'confirmed', 'arrived'];

const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
const blank = (v) => v == null || v === '';
const isOptOut = (c) => !!(c && c.marketingOptOut);
const hasGender = (c) => !!c && (c.gender === 'm' || c.gender === 'f');
const GENDER_RANK = { sarah: 3, chen: 2, name: 1 };
const genderRank = (c) => (hasGender(c) ? GENDER_RANK[c.genderBy == null ? 'sarah' : c.genderBy] || 1 : 0);

const OWN_RULE = new Set([
  'id', 'name', 'phone', 'msgs', 'deletedAt', 'marketingOptOut', 'optOutAt', 'optOutSource', 'createdAt', 'notes',
  'callBefore', 'gender', 'genderBy', 'mergedInto', 'mergedFrom', 'mergedAppts',
]);

function codedError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

export function cardHistory(appts, today, nowMinutes) {
  const out = { total: 0, paid: 0, future: 0, cancelled: 0, paidSum: 0 };
  for (const a of appts || []) {
    out.total += 1;
    if (a.status === 'paid') { out.paid += 1; out.paidSum += paidAmount(a); }
    if (a.status === 'cancelled') out.cancelled += 1;
    else if (!isPast(a, today, nowMinutes)) out.future += 1;
  }
  out.paidSum = Math.round(out.paidSum * 100) / 100;
  return out;
}

export function defaultKeepId(a, b, appts = []) {
  const count = (id) => appts.filter((x) => x.clientId === id).length;
  const na = count(a.id);
  const nb = count(b.id);
  if (na !== nb) return na > nb ? a.id : b.id;
  const ca = a.createdAt || '';
  const cb = b.createdAt || '';
  if (ca !== cb) {
    if (!ca) return b.id;
    if (!cb) return a.id;
    return ca < cb ? a.id : b.id;
  }
  return String(a.id) <= String(b.id) ? a.id : b.id;
}

export function mergedTarget(clientsById, id) {
  const seen = new Set();
  let c = clientsById.get(id);
  while (c && c.mergedInto && !seen.has(c.id)) {
    seen.add(c.id);
    c = clientsById.get(c.mergedInto);
  }
  return c && c.id !== id && !c.deletedAt ? c : null;
}

function mergedGender(keep, drop, nameCard, name) {
  const [first, second] = nameCard === drop ? [drop, keep] : [keep, drop];
  const pick = genderRank(second) > genderRank(first) ? second : first;
  if (genderRank(pick) > 0) {
    if (pick.genderBy === 'name' && cleanName(pick.name) !== name) {
      const guess = genderOfName(name);
      if (guess) return { gender: guess, genderBy: 'name' };
    }
    return { gender: pick.gender, genderBy: pick.genderBy == null ? null : pick.genderBy };
  }
  if ([keep, drop].some((c) => c.genderBy === 'sarah')) return { gender: null, genderBy: 'sarah' };
  const guess = genderOfName(name);
  return guess ? { gender: guess, genderBy: 'name' } : null;
}

export function planMerge({ keep, drop, appts = [], phoneFrom, nameFrom, at, newToken }) {
  if (!keep || !drop) throw codedError('הכרטיס לא נמצא', 'not_found');
  if (keep.id === drop.id) throw codedError('אי אפשר לאחד כרטיס עם עצמו', 'same');
  for (const c of [keep, drop]) {
    if (c.mergedInto) throw codedError(`הכרטיס של ${c.name} כבר אוחד עם כרטיס אחר`, 'merged');
    if (c.deletedAt) throw codedError(`הכרטיס של ${c.name} בארכיון`, 'archived');
  }
  const phoneCard = phoneFrom === keep.id ? keep : phoneFrom === drop.id ? drop : null;
  if (!phoneCard) throw codedError('צריך לבחור איזה טלפון נשאר', 'phone');
  const nameCard = nameFrom === drop.id ? drop : keep;
  const phone = phoneCard.phone;
  const name = cleanName(nameCard.name);
  const keepsPhone = (c) => c.phone === phone;

  const fill = {};
  for (const [k, v] of Object.entries(drop)) {
    if (!OWN_RULE.has(k) && !blank(v) && blank(keep[k])) fill[k] = clone(v);
  }

  const n1 = String(keep.notes || '').trim();
  const n2 = String(drop.notes || '').trim();
  const notes = [n1, n2 !== n1 ? n2 : ''].filter(Boolean).join(' · ');

  const src = [keep, drop].find((c) => isOptOut(c) && keepsPhone(c))
    || [keep, drop].find((c) => isOptOut(c) && c.optOutSource !== 'reply');
  const opt = src
    ? { marketingOptOut: true, optOutAt: src.optOutAt || null, optOutSource: src.optOutSource || null }
    : { marketingOptOut: false, optOutAt: null, optOutSource: null };

  const msgsOf = (c) => (c.msgs && typeof c.msgs === 'object' && !Array.isArray(c.msgs) ? c.msgs : {});
  const dropMsgs = { ...msgsOf(drop) };
  if (!keepsPhone(drop)) delete dropMsgs['optout-reply'];
  const msgs = clone(mergeMsgs(msgsOf(keep), dropMsgs));

  const created = [keep.createdAt, drop.createdAt].filter(Boolean).sort()[0] || null;
  const gender = mergedGender(keep, drop, nameCard, name);

  const client = {
    ...clone(keep),
    ...fill,
    ...(gender || {}),
    id: keep.id,
    name,
    phone,
    notes,
    callBefore: !!(keep.callBefore || drop.callBefore),
    createdAt: created,
    deletedAt: null,
    msgs,
    mergedFrom: [...(Array.isArray(keep.mergedFrom) ? keep.mergedFrom : []), drop.id],
    ...opt,
  };

  const changes = [];
  const moved = [];
  let newLinks = 0;
  for (const a of appts) {
    if (a.clientId !== keep.id && a.clientId !== drop.id) continue;
    const from = a.clientId === keep.id ? keep : drop;
    const ch = { id: a.id };
    if (from === drop) { ch.clientId = keep.id; moved.push(a.id); }
    if (OPEN_STATUSES.includes(a.status) && !keepsPhone(from)) { ch.token = newToken(); newLinks += 1; }
    if (ch.clientId || ch.token) changes.push(ch);
  }

  const archived = { ...clone(drop), deletedAt: at, mergedInto: keep.id, mergedAppts: moved };
  return {
    client, archived, changes, moved: moved.length, newLinks,
    optOutDropped: [keep, drop].some(isOptOut) && !opt.marketingOptOut,
  };
}
