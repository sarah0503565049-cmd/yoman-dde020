
export const MAX_PAYMENTS = { treatment: 3, series: 6 };

export function maxPayments(items, seriesIds) {
  const set = seriesIds instanceof Set ? seriesIds : new Set(seriesIds || []);
  return (items || []).some((it) => it && set.has(it.serviceId)) ? MAX_PAYMENTS.series : MAX_PAYMENTS.treatment;
}

export const seriesIdsOf = (services) => new Set((services || []).filter((s) => s && s.kind === 'series').map((s) => s.id));

export function fullNameOk(name) {
  return String(name || '').replace(/\s+/g, ' ').trim().split(' ').filter((w) => w.length >= 2).length >= 2;
}

export function mobileOk(phone) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.startsWith('972')) d = '0' + d.slice(3);
  return /^05\d{8}$/.test(d);
}

export function growMissing(client) {
  const c = client || {};
  const out = [];
  if (!fullNameOk(c.name)) out.push('שם מלא');
  if (!mobileOk(c.phone)) out.push('נייד');
  return out;
}
