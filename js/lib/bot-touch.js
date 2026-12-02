
export function ownerTouch(live, phone) {
  try {
    const api = live && live.bot;
    const p = String(phone || '').trim();
    if (!api || typeof api.touch !== 'function' || !p) return Promise.resolve(false);
    return Promise.resolve(api.touch(p)).then(() => true, () => false);
  } catch {
    return Promise.resolve(false);
  }
}
