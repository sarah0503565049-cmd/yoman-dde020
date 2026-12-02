
export const WA_BUSINESS_PACKAGE = 'com.whatsapp.w4b';

export function isAndroid(nav = globalThis.navigator) {
  if (!nav) return false;
  if (nav.userAgentData && nav.userAgentData.platform === 'Android') return true;
  return /Android/i.test(nav.userAgent || '');
}

export function waBusinessIntent(href) {
  const m = /^https:\/\/wa\.me\/(\d+)(?:\?text=([^#]*))?$/.exec(String(href || ''));
  if (!m) return null;
  const q = `phone=${m[1]}${m[2] ? `&text=${m[2]}` : ''}`;
  return `intent://send?${q}#Intent;scheme=whatsapp;package=${WA_BUSINESS_PACKAGE};S.browser_fallback_url=${encodeURIComponent(href)};end`;
}

export function waOpen(href, nav = globalThis.navigator) {
  if (!href) return { href: null };
  const intent = isAndroid(nav) ? waBusinessIntent(href) : null;
  return intent ? { href: intent } : { href, target: '_blank', rel: 'noopener' };
}
