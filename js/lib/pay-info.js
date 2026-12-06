
export const PAYBOX_MAX = 20;
export const BANK_MAX = 100;

const oneLine = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

export function cleanPayInfo(input = {}) {
  const paybox = oneLine(input.paybox);
  const bank = oneLine(input.bank);
  let error = '';
  const digits = paybox.replace(/\D/g, '');
  if (paybox && (!/^[\d\s+-]+$/.test(paybox) || digits.length < 9 || digits.length > 12 || paybox.length > PAYBOX_MAX)) {
    error = 'מספר הפייבוקס: רק ספרות, למשל 050-1234567';
  } else if (bank.length > BANK_MAX) {
    error = `פרטי ההעברה ארוכים מדי (עד ${BANK_MAX} תווים)`;
  } else if (bank && !/\d/.test(bank)) {
    error = 'בפרטי ההעברה חסרים מספרים: בנק, סניף ומספר חשבון';
  }
  return { value: { paybox, bank }, error, complete: !!(paybox && bank) };
}
