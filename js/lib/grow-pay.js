
export const GROW_METHOD = 'אשראי';

export function growPayOn(settings, live) {
  return !!(settings && settings.growPay && settings.growPay.on === true && live && typeof live.pay === 'function');
}

export function payState(row) {
  if (!row) return 'waiting';
  if (row.status === 'mismatch') return 'mismatch';
  if (row.status === 'paid') return Array.isArray(row.extra) && row.extra.length ? 'double' : 'paid';
  return 'waiting';
}

export function payErrorText(info, status) {
  const e = info && info.error;
  const d = String((info && info.detail) || '');
  if (status === 401 || e === 'login') return 'צריך להתחבר מחדש ליומן, ואז לנסות שוב.';
  if (status === 403 || e === 'owner') return 'החשבון הזה לא מורשה לגבות.';
  if (e === 'setup') return 'החיבור לגרואו עוד לא הוגדר עד הסוף.';
  if (/status paid/.test(d)) return 'התור הזה כבר שולם.';
  if (/status (cancelled|free)/.test(d)) return 'התור הזה סגור, אי אפשר לגבות עליו.';
  if (e === 'make') return 'דף התשלום של גרואו לא נפתח. אפשר לנסות שוב בעוד רגע.';
  return 'דף התשלום לא נפתח. אפשר לנסות שוב.';
}

export function backUrl(loc) {
  const href = String((loc && loc.href) || '');
  return href.split('#')[0];
}
