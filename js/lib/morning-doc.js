
import { isYmd, todayYmd } from './time.js';
import { itemDiscount, fmtPct, unitPriceOf } from './model.js';

export const DOC_TYPE = 320; // חשבונית מס / קבלה

const docR2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const docNum = (n) => String(docR2(n));
const docQty = (it) => Math.max(1, Math.round(Number(it && it.qty) || 1));

export const METHODS = {
  'מזומן': { type: 1 },
  'אשראי': { type: 3 },
  'העברה בנקאית': { type: 4 },
  'פייבוקס': { type: 10, appType: 3 },
  'ביט': { type: 10, appType: 1 },
};

export const MORNING_DEFAULT = ['מזומן', 'העברה בנקאית', 'פייבוקס', 'אשראי', 'ביט'];

export function morningMethods(settings) {
  const m = settings && settings.morning;
  const list = m && Array.isArray(m.methods) ? m.methods : MORNING_DEFAULT;
  return list.filter((x) => x in METHODS);
}

export function morningOn(settings) {
  const m = settings && settings.morning;
  return !!(m && m.on === true && isYmd(m.from));
}

export function paidDay(a) {
  const at = a && a.payment && a.payment.paidAt;
  if (!at) return null;
  const t = new Date(at);
  return Number.isNaN(t.getTime()) ? null : todayYmd(t);
}

export function hasInvoice(a) {
  return !!((a && a.invoice && String(a.invoice.no || '').trim()) || (a && a.payment && String(a.payment.invoiceNo || '').trim()));
}

export function dueForMorning(a, settings) {
  if (!morningOn(settings)) return false;
  if (!a || a.status !== 'paid' || !a.payment || a.gone) return false;
  if (hasInvoice(a)) return false;
  if (a.payment.source === 'tiffulit') return false;
  if (!morningMethods(settings).includes(a.payment.method)) return false;
  const day = paidDay(a);
  return !!day && day >= settings.morning.from;
}

export function docPhone(phone) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.startsWith('972')) d = '0' + d.slice(3);
  return /^05\d{8}$/.test(d) ? `${d.slice(0, 3)}-${d.slice(3)}` : '';
}

const docEmailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(e || '').trim());

export function incomeRows(a) {
  const rows = [];
  for (const it of (a && a.items) || []) {
    const price = docR2(it.price);
    if (!(price > 0)) continue;
    const q = docQty(it);
    const unit = unitPriceOf(it);
    const exact = q > 1 && docR2(unit * q) === price;
    const d = itemDiscount(it);
    let description = String(it.name || '').trim() || 'טיפול';
    if (q > 1 && !exact) description += ` × ${q}`;
    if (d.amount > 0) description += ` · מחירון ${docNum(d.list)} ₪, הנחה ${fmtPct(d.pct)}`;
    rows.push({ description, quantity: exact ? q : 1, price: exact ? unit : price, currency: 'ILS', vatType: 1 });
  }
  return rows;
}

export function clinicDoc(a, client, opt = {}) {
  if (!a || a.status !== 'paid' || !a.payment) return { problem: 'התור לא מסומן "שולם"' };
  const p = a.payment;
  const how = METHODS[p.method];
  if (!how) return { problem: /^צ['׳]ק$/.test(String(p.method || '')) ? 'צ\'ק: מורנינג צריכה את פרטי הבנק, להפיק ביד' : `אמצעי התשלום "${p.method || ''}" לא מוכר` };
  const day = paidDay(a);
  if (!day) return { problem: 'חסר תאריך התשלום' };
  const income = incomeRows(a);
  if (!income.length) return { problem: 'אין פריטים בתור' };
  const items = docR2(income.reduce((s, x) => s + x.price * x.quantity, 0));
  const amount = docR2(p.amount);
  if (items !== amount) return { problem: `סכום התשלום (${docNum(amount)} ₪) שונה מסכום הפריטים (${docNum(items)} ₪)` };
  const tip = docR2(p.tip);
  if (tip > 0) income.push({ description: 'טיפ', quantity: 1, price: tip, currency: 'ILS', vatType: 1 });
  const total = docR2(amount + tip);
  if (!(total > 0)) return { problem: 'סכום אפס' };

  const pay = { date: day, type: how.type, price: total, currency: 'ILS' };
  if (how.appType) pay.appType = how.appType;
  if (how.type === 3) {
    const n = Math.max(1, Math.min(36, Math.round(Number(p.payments) || 1)));
    pay.dealType = n > 1 ? 2 : 1;
    pay.numPayments = n;
    pay.cardType = 0;
  }
  const c = client || {};
  const name = String(c.name || '').replace(/\s+/g, ' ').trim() || 'לקוח/ה';
  const cl = { name };
  const phone = docPhone(c.phone);
  if (phone) cl.mobile = phone;
  if (opt.emailClient !== false && docEmailOk(c.email)) cl.emails = [String(c.email).trim()];
  return {
    doc: {
      type: DOC_TYPE, lang: 'he', currency: 'ILS', vatType: 0,
      client: cl, income, payment: [pay],
      attachment: !!cl.emails,
    },
    total,
  };
}
