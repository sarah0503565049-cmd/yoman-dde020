
import { html, useState, useEffect } from '../../vendor/preact-htm.js';
import { Section, Card, Button, IconButton, List, Notice, toast, confirmSheet } from '../ui/bits.js';
import { syncInfo } from '../boot.js';
import { getStore } from '../data/store.js';
import { todayYmd, nowMin, fmtTime, fmtDayMonth, addDays } from '../lib/time.js';
import { formatPhone, futureAppts } from '../lib/model.js';
import { waLink } from '../lib/senders.js';
import { waOpen } from '../lib/wa-open.js';
import { ownerTouch } from '../lib/bot-touch.js';
import { botQuiet } from '../lib/bot-status.js';

const POLL_MS = 60 * 1000;
const PREFER = { call: 'מעדיף/ה שיחה', message: 'מעדיף/ה הודעה' };

export function demoNotes(today) {
  const at = (h, m, d = today) => new Date(`${d}T${String(h - 2).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`).toISOString();
  const y = addDays(today, -1);
  return [
    { id: 9001, at: at(10, 12), day: today, kind: 'callback', phone: '+972521110001', name: 'מיכל ברק', text: 'ביקור בית במבשרת לאמא שלה, אחרי הצהריים', prefer: 'call', done_at: null },
    { id: 9002, at: at(17, 40, y), day: y, kind: 'callback', phone: '+972541110002', name: '', text: 'שלח/ה תמונה של הציפורן ושאל/ה אם זו פטרת', prefer: 'message', done_at: null },
    { id: 9003, at: at(11, 5), day: today, kind: 'asked', phone: '+972501110003', name: 'יוסי כהן', text: 'טיפול בחודרנית', prefer: null, done_at: null },
    { id: 9004, at: at(12, 30), day: today, kind: 'booked', phone: '+972531110004', name: 'רונית לוי', text: 'פדיקור פרא-רפואי מלא · שני 30/11, 10:00', prefer: null, done_at: null },
  ];
}

export function botView(notes, today, hasAppt = null) {
  const list = (notes || []).slice().sort((a, b) => a.id - b.id);
  const callbacks = list.filter((n) => n.kind === 'callback' && !n.done_at);
  const booked = list.filter((n) => n.kind === 'booked' && n.day === today);
  const bookedPhones = new Set(booked.map((n) => n.phone));
  const asked = new Map();
  for (const n of list.filter((x) => x.kind === 'asked' && x.day === today && !bookedPhones.has(x.phone) && !(hasAppt && hasAppt(x.phone)))) {
    const a = asked.get(n.phone) || { ...n, what: [] };
    if (!a.what.includes(n.text)) a.what.push(n.text);
    asked.set(n.phone, a);
  }
  return { callbacks, asked: [...asked.values()], booked };
}

function whenOf(n, today) {
  if (n.day === today && n.at) return fmtTime(nowMin(new Date(n.at)));
  return n.day === addDays(today, -1) ? 'אתמול' : fmtDayMonth(n.day);
}
const who = (n) => n.name || formatPhone(n.phone) || 'בלי שם';

function NoteRow({ n, sub, children }) {
  return html`<div class="row home-split bot-row">
    <span class="home-split-link">
      <span class="row-main">
        <span class="home-title-line"><span class=${n.name ? 'row-title' : 'row-title bot-phone'}>${who(n)}</span>${n.when && html`<span class="home-days">${n.when}</span>`}</span>
        ${[].concat(sub || []).filter(Boolean).map((x) => html`<span class="row-sub">${x}</span>`)}
      </span>
    </span>
    <span class="row-end">${children}</span>
  </div>`;
}
const contact = (n) => html`
  ${n.phone && html`<${IconButton} icon="phone" label="חיוג" href=${'tel:' + n.phone} />`}
  ${n.phone && html`<${IconButton} icon="whatsapp" label="וואטסאפ" ...${waOpen(waLink(n.phone))} onClick=${() => ownerTouch(syncInfo(), n.phone)} />`}`;

export function BotCard({ settings, appts = null, clients = null }) {
  const today = todayYmd();
  const real = syncInfo();
  const api = real && real.bot;
  const demo = !real && !!(settings && settings.demo);
  const [state, setState] = useState({ notes: demo ? demoNotes(today) : null, status: demo ? {} : null, error: false });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!api) return undefined;
    let alive = true;
    const load = async () => {
      try {
        const [notes, status] = await Promise.all([api.notes(todayYmd()), api.status()]);
        if (alive) setState({ notes, status, error: false });
      } catch (err) {
        console.warn('bot', err);
        if (alive) setState((s) => ({ ...s, error: true }));
      }
    };
    load();
    const t = setInterval(load, POLL_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { alive = false; clearInterval(t); document.removeEventListener('visibilitychange', onVisible); };
  }, [api]);

  const bot = (settings && settings.bot) || null;
  const future = appts && clients ? futureAppts(appts, clients, { date: today, min: -1 }) : null;
  const v = botView(state.notes, today, future && future.hasPhone);
  if (!demo && !bot && !v.callbacks.length) return null;

  const on = !!(bot && bot.on === true);
  const only = (bot && Array.isArray(bot.onlyPhones) ? bot.onlyPhones : []).filter(Boolean);
  const quiet = on && state.status ? botQuiet(state.status) : null;

  const done = async (n) => {
    try {
      if (api) await api.done(n.id);
      setState((s) => ({ ...s, notes: (s.notes || []).map((x) => (x.id === n.id ? { ...x, done_at: new Date().toISOString() } : x)) }));
      toast('סומן שטופל');
    } catch (err) { toast(err.message); }
  };
  const flip = async () => {
    const turnOn = !on;
    const ok = await confirmSheet(turnOn
      ? { title: 'להדליק את הבוט?', text: only.length
        ? `במצב ניסיון: חן עונה רק ל-${only.map(formatPhone).join(', ')}. כל השאר ממשיכים להגיע אלייך כרגיל.`
        : 'מעכשיו חן עונה בקו הישיר 058-7801908 לכל מי שכותב/ת, חוץ משיחות שענית בהן היום בעצמך. בקבוצות היא לא עונה.', ok: 'כן, להדליק' }
      : { title: 'לכבות את הבוט?', text: 'ההודעות ימשיכו להגיע אלייך כרגיל, בלי תשובה אוטומטית.', ok: 'כן, לכבות' });
    if (!ok) return;
    setBusy(true);
    try { await getStore().saveSettings({ bot: { ...(bot || {}), on: turnOn } }); toast(turnOn ? 'הבוט דולק' : 'הבוט כבוי'); } catch (err) { toast(err.message); }
    setBusy(false);
  };

  const stamp = (n) => ({ ...n, when: whenOf(n, today) });
  return html`<${Section} title="הבוט בוואטסאפ" id="bot">
    ${state.error && html`<${Notice} kind="warn">לא הצלחתי לקרוא מה הבוט רשם. אנסה שוב בעוד דקה.</${Notice}>`}
    ${quiet && html`<${Notice} kind="warn" title="הבוט לא קיבל הודעות בשבוע האחרון">ההודעה האחרונה הגיעה ב-${fmtDayMonth(quiet.lastYmd)}. כדאי לשלוח הודעת ניסיון לקו הישיר ולראות שחן עונה.</${Notice}>`}
    <p class="sub bot-sum">${on ? (only.length ? 'דולק, במצב ניסיון.' : 'דולק.') : 'כבוי.'} היום נקבעו ${v.booked.length}, שאלו ולא קבעו ${v.asked.length}.</p>

    ${v.callbacks.length > 0 && html`<h3 class="bot-h">לחזור אל</h3>
      <${List}>
        ${v.callbacks.map((n0) => {
          const n = stamp(n0);
          return html`<${NoteRow} key=${n.id} n=${n} sub=${[n.text, PREFER[n.prefer]]}>
            ${contact(n)}
            <${IconButton} icon="check" label="טופל" onClick=${() => done(n)} />
          </${NoteRow}>`;
        })}
      </${List}>`}

    ${v.asked.length > 0 && html`<h3 class="bot-h">שאלו היום ולא קבעו</h3>
      <${List}>
        ${v.asked.map((n0) => { const n = stamp(n0); return html`<${NoteRow} key=${n.id} n=${n} sub=${n.what.join(', ')}>${contact(n)}</${NoteRow}>`; })}
      </${List}>`}

    ${v.booked.length > 0 && html`<h3 class="bot-h">נקבעו היום דרך הבוט</h3>
      <${List}>
        ${v.booked.map((n0) => { const n = stamp(n0); return html`<${NoteRow} key=${n.id} n=${n} sub=${n.text} />`; })}
      </${List}>`}

    ${bot && html`<${Card} class="bot-switch">
      <${Button} kind=${on ? 'soft' : 'primary'} onClick=${flip} disabled=${busy}>${on ? 'כיבוי הבוט' : 'הדלקת הבוט'}</${Button}>
    </${Card}>`}
  </${Section}>`;
}
