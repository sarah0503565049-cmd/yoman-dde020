
import { todayYmd } from './time.js';

export const QUIET_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export function botLastIn(status) {
  const at = Date.parse(status && status.lastRun && status.lastRun.at);
  return Number.isFinite(at) ? at : null;
}

export function botQuiet(status, now = Date.now(), days = QUIET_DAYS) {
  const at = botLastIn(status);
  if (at == null || now - at <= days * DAY_MS) return null;
  return { lastYmd: todayYmd(new Date(at)) };
}
