
import { isYmd, todayYmd, fmtDate } from './time.js';
import { itemDiscount, itemLabel, fmtPct } from './model.js';
import { morningOn, morningMethods } from './morning-doc.js';

const fmtNum = (n) => String(Math.round((Number(n) || 0) * 100) / 100);

export const GROW_METHODS = [];

export const GROW_PATH = ['מסמכים', 'דו"ח מסמכים', 'מסמך חדש'];

export function paidOn(a) {
  const at = a && a.payment && a.payment.paidAt;
  if (!at) return null;
  const t = new Date(at);
  return Number.isNaN(t.getTime()) ? null : todayYmd(t);
}

export function growMethodsOf(settings) {
  return settings && Array.isArray(settings.growMethods) ? settings.growMethods : GROW_METHODS;
}

export function needsInvoice(a, settings) {
  if (!a || a.status !== 'paid' || !a.payment) return false;
  const p = a.payment;
  if (String(p.invoiceNo || '').trim()) return false;
  if (a.invoice && String(a.invoice.no || '').trim()) return false;
  if (p.source === 'tiffulit') return false;
  const from = settings && settings.invoicesFrom;
  if (!isYmd(from)) return false;
  if (!p.method || growMethodsOf(settings).includes(p.method)) return false;
  const day = paidOn(a);
  return !!day && day >= from;
}

export function invoicesDue(appts, settings) {
  return (appts || [])
    .filter((a) => needsInvoice(a, settings))
    .sort((x, y) => String(x.payment.paidAt).localeCompare(String(y.payment.paidAt)) || String(x.id).localeCompare(String(y.id)));
}

export function methodsOn(settings, today) {
  const list = (settings && Array.isArray(settings.paymentMethods)) ? settings.paymentMethods : [];
  const from = (settings && settings.methodsFrom) || {};
  return list.filter((m) => !(isYmd(from[m]) && from[m] > today));
}

export function invoiceLines(a, clientName) {
  const p = (a && a.payment) || {};
  const day = paidOn(a);
  const amount = Number(p.amount) || 0;
  const tip = Number(p.tip) || 0;
  const lines = [
    { key: 'client', label: 'לקוח/ה', value: clientName || '', copy: clientName || '' },
    { key: 'date', label: 'תאריך התשלום', value: day ? fmtDate(day) : '', copy: day ? fmtDate(day) : '' },
    ...((a && a.items) || []).flatMap((it, i) => {
      const d = itemDiscount(it);
      const row = { key: 'item' + i, label: 'פריט', value: itemLabel(it), copy: it.name, price: Number(it.price) || 0 };
      if (!(d.amount > 0)) return [row];
      return [row, { key: 'disc' + i, label: 'הנחה', value: `${fmtPct(d.pct)} ממחיר ${fmtNum(d.list)} ₪`, copy: String(d.pct) }];
    }),
    { key: 'amount', label: 'סכום', value: amount, copy: String(amount), money: true },
  ];
  if (tip > 0) lines.push({ key: 'tip', label: 'טיפ', value: tip, copy: String(tip), money: true });
  lines.push({ key: 'method', label: 'אמצעי תשלום', value: p.method || '', copy: p.method || '' });
  return lines;
}

export function cleanInvoiceNo(raw) {
  const value = String(raw == null ? '' : raw).trim();
  if (!value) return { value: null, error: 'חסר מספר חשבונית' };
  if (!/^\d+$/.test(value)) return { value: null, error: 'במספר החשבונית כותבים רק ספרות' };
  return { value, error: null };
}

export function unpayWarning(a) {
  const auto = a && a.invoice && String(a.invoice.no || '').trim();
  if (auto) return `חשבונית ${auto} כבר יצאה במורנינג, וצריך לבטל אותה שם במסמך זיכוי.`;
  const no = a && a.payment && String(a.payment.invoiceNo || '').trim();
  return no ? `חשבונית ${no} כבר יצאה בגרואו, וצריך לבטל אותה שם במסמך זיכוי.` : null;
}

export function invoiceNoOf(a) {
  return String((a && a.invoice && a.invoice.no) || (a && a.payment && a.payment.invoiceNo) || '').trim();
}

export const MORNING_STALE_MIN = 45;
function stopText(stop) {
  if (stop === 'key') return 'המפתח של מורנינג לא עובד';
  if (stop === 'no-key') return 'חסר המפתח של מורנינג בשרת';
  if (stop === 'no-from') return 'חסר התאריך שממנו מפיקים';
  if (stop.startsWith('flood')) return 'יותר מדי תשלומים מחכים בבת אחת';
  return stop;
}
export function morningState(a, settings, now = Date.now()) {
  if (!a || !a.payment || !morningOn(settings) || !morningMethods(settings).includes(a.payment.method)) return null;
  const r = (settings && settings.morningApi) || {};
  const at = Date.parse(r.at || '');
  if (!(now - at < MORNING_STALE_MIN * 60000)) return { kind: 'stale', text: 'החשבוניות האוטומטיות לא רצות כרגע. לבדוק במורנינג לפני שמפיקים ביד' };
  const find = (list) => (Array.isArray(list) ? list.find((x) => x && x.apptId === a.id) : null);
  const u = find(r.unsure);
  if (u) return { kind: 'unsure', text: u.no ? `יצאה במורנינג, מספר ${u.no}, אבל לא נשמרה כאן` : 'לא ידוע אם יצאה. לבדוק במורנינג לפני שמפיקים ביד' };
  const fl = find(r.failed);
  if (fl) return { kind: 'failed', text: `מורנינג לא הפיקה: ${fl.error || 'סירוב'}. להפיק ביד` };
  const p = find(r.problems);
  if (p) return { kind: 'problem', text: `לא יוצאת לבד: ${p.problem}. להפיק ביד` };
  const stop = String(r.stop || '');
  if (stop && !stop.startsWith('flood-shop')) return { kind: 'stopped', text: `החשבוניות האוטומטיות עצרו: ${stopText(stop)}. לבדוק במורנינג לפני שמפיקים ביד` };
  return { kind: 'auto', text: 'יוצאת לבד ממורנינג, תוך כמה דקות' };
}
