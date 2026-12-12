
import { html, useState, useEffect, useRef } from '../../vendor/preact-htm.js';
import {
  Page, Section, Card, Button, TextButton, TextInput, IconButton, Chip, Chips, Notice, Empty, Loader, Sheet, Field, NumberInput, TextArea,
  StatusBadge, Tag, Dot, Money, Toggle, Select, fmtMoney, toast, askSheet, confirmSheet, List, Row,
} from '../ui/bits.js';
import { Icon } from '../ui/icons.js';
import { useData } from '../ui/hooks.js';
import { back as routerBack, go, afterPendingPop } from '../router.js';
import { getStore } from '../data/store.js';
import {
  STATUS, CANCELLED_BY, FREE_REASONS, apptTotal, apptDiscount, apptEnd, findConflicts, formatPhone, callReminderOn, callDaysOf, callDate,
  forLine, addProduct, isProductItem, itemLabel, isPast, futureAppts, nextApptLine,
} from '../lib/model.js';
import { payReminderNow, markFor, markPatch } from '../lib/outbox.js';
import { waLink } from '../lib/senders.js';
import { TillLine } from './till-lines.js';
import { expandBlocks } from '../lib/recur.js';
import { fmtDateLong, fmtDayMonth, fmtTime, fmtDuration, todayYmd, nowMin } from '../lib/time.js';
import { methodsOn, unpayWarning, invoiceNoOf } from '../lib/invoices.js';
import { REVIEW_LINE } from '../lib/online-text.js';
import { GROW_METHOD, growPayOn, payState, backUrl } from '../lib/grow-pay.js';
import { maxPayments, seriesIdsOf, growMissing } from '../lib/pay-plan.js';
import { syncInfo } from '../boot.js';
import { waOpen } from '../lib/wa-open.js';
import { ownerTouch } from '../lib/bot-touch.js';

const FALLBACK = '/cal';
const CHIP_STATUSES = ['booked', 'confirmed', 'arrived', 'noshow'];
const CALL_DAYS = [{ value: 1, label: 'יום לפני' }, { value: 2, label: 'יומיים לפני' }, { value: 3, label: '3 ימים לפני' }, { value: 4, label: '4 ימים לפני' }];

const nextApptPath = (a) => {
  const first = a.items && a.items[0];
  return `/appt/new?client=${a.clientId}${first && first.serviceId ? '&service=' + first.serviceId : ''}&min=${a.startMin}&next=1`;
};

const settle = async () => {
  await new Promise((r) => setTimeout(r, 80));
  await new Promise((r) => afterPendingPop(r));
};

const errText = (e) => (e && e.message) || 'משהו השתבש, אפשר לנסות שוב';

async function confirmRestore(a) {
  const s = getStore();
  const [settings, appts, blocks, clients] = await Promise.all([
    s.getSettings(), s.listAppointments({ from: a.date, to: a.date }), s.listBlocks(), s.listClients(),
  ]);
  const names = new Map(clients.map((c) => [c.id, c.name]));
  const found = findConflicts(
    { date: a.date, startMin: a.startMin, durationMin: a.durationMin, items: a.items, homeVisit: a.homeVisit || null },
    appts, expandBlocks(blocks, a.date, a.date),
    { ignoreApptId: a.id, bufferMin: settings.bufferMin },
  );
  if (!found.length) return true;
  const hard = found.some((f) => f.type !== 'buffer');
  const lines = found.map((f) => {
    const who = f.type === 'block' ? f.ref.title : names.get(f.ref.clientId) || 'תור';
    const base = `${fmtTime(f.startMin)} עד ${fmtTime(f.startMin + f.durationMin)} · ${who}${f.travel ? ' · כולל נסיעה' : ''}`;
    return hard && f.type === 'buffer' ? `${base} · בלי זמן ניקיון` : base;
  });
  const pick = await askSheet({
    title: hard ? 'השעה הזאת תפוסה' : 'אין זמן ניקיון בין התורים',
    lines,
    choices: [{ value: true, label: 'לקבוע בכל זאת', kind: 'primary' }, { value: false, label: 'חזרה', kind: 'soft' }],
  });
  return pick === true;
}

function TillSheet({ open, appt, client, methods, growOn, products, seriesIds, nextAppt = null, onClose }) {
  const [method, setMethod] = useState(null);
  const [items, setItems] = useState(appt.items || []);
  const itemsRef = useRef(items);
  const dirty = useRef(false);
  const [pq, setPq] = useState('');
  const [tip, setTip] = useState(null);
  const [view, setView] = useState('till'); // till | free | grow | done
  const [doneKind, setDoneKind] = useState('paid');
  const [reason, setReason] = useState(null);
  const [fnote, setFnote] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [grow, setGrow] = useState(null); // { ref, url, amount, state }
  const [npay, setNpay] = useState(1);     // מספר התשלומים באשראי (08/12/2026): עד 3, ועד 6 כשיש סדרה בתור

  useEffect(() => {
    if (open) {
      setMethod(null); setTip(null); setView('till'); setReason(null); setFnote(''); setErr(''); setBusy(false); setGrow(null); setPq(''); setNpay(1);
      setItems(appt.items || []); itemsRef.current = appt.items || []; dirty.current = false;
    }
  }, [open]);

  const saveItems = async () => {
    if (!dirty.current) return;
    dirty.current = false;
    try {
      await getStore().patchAppointment(appt.id, { items: itemsRef.current.map((it) => ({ ...it, price: Number(it.price) || 0 })) });
    } catch (e) { dirty.current = true; throw e; }
  };
  const setLines = (next, now) => {
    itemsRef.current = next;
    dirty.current = true;
    setItems(next);
    if (now) saveItems().catch((e) => toast(errText(e)));
  };
  const total = apptTotal({ items });
  const maxPay = maxPayments(items, seriesIds);
  const payments = Math.min(npay, maxPay);
  const missing = growMissing(client);
  const close = () => { saveItems().catch((e) => toast(errText(e))); onClose(); };

  const growRef = grow && grow.ref;
  useEffect(() => {
    if (!open || view !== 'grow' || !growRef) return undefined;
    const live = syncInfo();
    let stop = false;
    let n = 0;
    const tick = async () => {
      if (stop) return;
      n += 1;
      try {
        const st = payState(await live.payStatus(growRef));
        if (stop) return;
        if (st === 'paid' || st === 'double') { setGrow((g) => ({ ...g, state: st })); if (st === 'paid') { setDoneKind('paid'); setView('done'); } return; }
        if (st === 'mismatch') { setGrow((g) => ({ ...g, state: st })); return; }
      } catch { /* רשת חלשה: ממשיכים לנסות */ }
      if (n < 400) setTimeout(tick, 3000);
    };
    const t = setTimeout(tick, 3000);
    return () => { stop = true; clearTimeout(t); };
  }, [open, view, growRef]);

  const payGrow = async () => {
    if (busy) return;
    const w = window.open('', '_blank');
    setBusy(true);
    setErr('');
    try {
      await saveItems();
      const r = await syncInfo().pay({ apptId: appt.id, total, tip: Number(tip) || 0, payments, back: backUrl(window.location) });
      if (w && !w.closed) { try { w.opener = null; w.location.href = r.url; } catch { /* הכפתור "לפתוח שוב" נשאר */ } }
      setGrow({ ref: r.ref, url: r.url, amount: r.amount, state: 'waiting' });
      setView('grow');
    } catch (e) {
      if (w && !w.closed) w.close();
      setErr(e && e.payText ? e.payText : errText(e));
    }
    setBusy(false);
  };

  const pay = async () => {
    if (!method || busy) return;
    setBusy(true);
    try {
      await saveItems();
      await getStore().payAppointment(appt.id, { method, tip: tip || 0 });
      setDoneKind('paid');
      setView('done');
    } catch (e) {
      toast(errText(e));
    }
    setBusy(false);
  };

  const closeFree = async () => {
    if (!reason || busy) return;
    setBusy(true);
    setErr('');
    try {
      await saveItems();
      await getStore().closeFree(appt.id, { kind: reason, note: fnote.trim() });
      setDoneKind('free');
      setView('done');
    } catch (e) {
      setErr(errText(e));
    }
    setBusy(false);
  };

  const canFree = reason && (reason !== 'other' || fnote.trim());
  const viaGrow = growOn && method === GROW_METHOD;
  let footer = null;
  if (view === 'till' && viaGrow) footer = html`<${Button} disabled=${busy} onClick=${payGrow}>לתשלום באשראי</${Button}>`;
  else if (view === 'till') footer = html`<${Button} disabled=${!method || busy} onClick=${pay}>שולם</${Button}>`;
  if (view === 'grow') {
    footer = html`<${Button} kind="soft" href=${grow.url} target="_blank" rel="noopener noreferrer">לפתוח שוב את דף התשלום</${Button}>
      <${Button} kind="soft" onClick=${() => setView('till')}>חזרה לקופה</${Button}>`;
  }
  if (view === 'pick') footer = html`<${Button} kind="soft" onClick=${() => { setPq(''); setView('till'); }}>חזרה לקופה</${Button}>`;
  if (view === 'free') {
    footer = html`<${Button} disabled=${!canFree || busy} onClick=${closeFree}>סגירה</${Button}>
      <${Button} kind="soft" onClick=${() => { setErr(''); setView('till'); }}>חזרה</${Button}>`;
  }

  const title = view === 'free' ? 'סגירה ללא תשלום' : view === 'grow' ? 'תשלום באשראי' : view === 'pick' ? 'הוספת מוצר' : 'לקופה';
  const locked = !!grow || busy;
  const t = pq.trim().toLowerCase();
  const found = (products || []).filter((s) => !t || s.name.toLowerCase().includes(t) || String(s.shortName || '').toLowerCase().includes(t));
  const pick = (svc) => { setLines(addProduct(itemsRef.current, svc), true); setPq(''); setView('till'); };

  return html`<${Sheet} open=${open} onClose=${close} title=${title} footer=${footer}>
    ${view === 'done' && html`<div class="till-done">
      <${Notice} icon="check" title=${doneKind === 'free' ? 'נסגר ללא תשלום' : 'נרשם ששולם'} />
      ${nextAppt
        ? html`<p class="ac-note">${nextApptLine(nextAppt)}</p>
          <${Button} onClick=${close}>סיום</${Button}>`
        : html`<${Button} onClick=${() => { close(); go(nextApptPath(appt)); }}>לקבוע את התור הבא</${Button}>
          <${Button} kind="soft" onClick=${close}>סיום</${Button}>`}
    </div>`}
    ${view === 'till' && html`
      <div class="till-lines">
        ${items.map((it, i) => html`<${TillLine} key=${(it.serviceId || 'x') + ':' + i} item=${it} locked=${locked}
          onChange=${(next, now) => setLines(items.map((x, k) => (k === i ? next : x)), now)}
          onCommit=${() => saveItems().catch((e) => toast(errText(e)))}
          onRemove=${isProductItem(it) ? () => setLines(items.filter((_, k) => k !== i), true) : null} />`)}
      </div>
      ${!grow && html`<${Button} kind="soft" icon="plus" disabled=${busy} onClick=${() => setView('pick')}>הוספת מוצר</${Button}>`}
      <div class="till-total"><span>סה"כ</span><${Money} value=${total} /></div>
      <${Field} label="אמצעי תשלום">
        <${Chips}>${methods.map((m) => html`<${Chip} key=${m} active=${method === m} onClick=${() => setMethod(m)}>${m}</${Chip}>`)}</${Chips}>
      </${Field}>
      <${Field} label="טיפ">
        <${NumberInput} value=${tip} onChange=${setTip} suffix="₪" placeholder="לא חובה" />
      </${Field}>
      ${viaGrow && html`<${Field} label="מספר תשלומים">
        <${Chips}>${Array.from({ length: maxPay }, (_, i) => i + 1).map((n) => html`<${Chip} key=${n} active=${payments === n} disabled=${busy} onClick=${() => setNpay(n)}>${n}</${Chip}>`)}</${Chips}>
      </${Field}>`}
      ${viaGrow && missing.length > 0 && html`<${Notice}>בכרטיס חסר ${missing.join(' ו')}, ולכן בדף של גרואו יבקשו שם וטלפון. אפשר להשלים בכרטיס לפני התשלום.</${Notice}>`}
      ${err && html`<${Notice} kind="danger">${err}</${Notice}>`}
      ${viaGrow && html`<${TextButton} class="till-free" disabled=${busy} onClick=${pay}>נרשם ששולם בלי גרואו</${TextButton}>`}
      ${!appt.everPaid && html`<${TextButton} class="till-free" onClick=${() => setView('free')}>סגירה ללא תשלום</${TextButton}>`}`}
    ${view === 'pick' && html`
      <${TextInput} icon="search" value=${pq} onChange=${setPq} placeholder="חיפוש מוצר" autocomplete="off" />
      ${found.length === 0 && html`<${Empty} text=${(products || []).length ? 'לא נמצאו מוצרים' : 'אין מוצרים ברשימת הפריטים. מוסיפים ב"עוד" ⇐ פריטים'} />`}
      ${found.length > 0 && html`<${List}>${found.map((s) => html`<${Row} key=${s.id} start=${html`<${Dot} color=${s.color} />`} title=${s.name}
        right=${html`<${Money} value=${s.price} />`} onClick=${() => pick(s)} />`)}</${List}>`}`}
    ${view === 'grow' && grow && html`
      <div class="till-total"><span>לתשלום</span><${Money} value=${grow.amount} /></div>
      ${grow.state === 'mismatch'
        ? html`<${Notice} kind="danger" title="גרואו קיבלו סכום אחר">התור לא סומן ששולם. לבדוק בגרואו, במחשב: עסקאות.</${Notice}>`
        : grow.state === 'double'
          ? html`<${Notice} kind="danger" title="שולם פעמיים על אותו דף">התור סומן ששולם. לבדוק בגרואו, במחשב: עסקאות, ולזכות את הכפול.</${Notice}>`
          : html`<${Notice} icon="coin" title="דף התשלום של גרואו נפתח בחלון">ממלאים שם את הכרטיס. אחרי התשלום החלון נסגר, והתור מסומן ששולם לבד.</${Notice}>
            <div class="till-wait" role="status" aria-label="מחכים לתשלום"><span class="loader-dots"><span /><span /><span /></span></div>`}`}
    ${view === 'free' && html`
      ${err && html`<${Notice} kind="danger">${err}</${Notice}>`}
      <${Field} label="סיבה">
        <${Chips}>${Object.entries(FREE_REASONS).map(([k, l]) => html`<${Chip} key=${k} active=${reason === k} onClick=${() => setReason(k)}>${l}</${Chip}>`)}</${Chips}>
      </${Field}>
      <${Field} label="הערה" hint=${reason === 'other' ? 'חובה לכתוב מה הסיבה' : undefined}>
        <${TextInput} value=${fnote} onChange=${setFnote} />
      </${Field}>`}
  </${Sheet}>`;
}

function CancelSheet({ open, busy, onClose, onSubmit }) {
  const [who, setWho] = useState(null);
  const [reason, setReason] = useState('');
  useEffect(() => { if (open) { setWho(null); setReason(''); } }, [open]);
  const footer = html`<${Button} disabled=${!who || busy} onClick=${() => onSubmit(who, reason)}>ביטול התור</${Button}>
    <${Button} kind="soft" onClick=${onClose}>חזרה</${Button}>`;
  return html`<${Sheet} open=${open} onClose=${onClose} title="ביטול התור" footer=${footer}>
    <${Field} label="מי ביטל/ה?">
      <${Chips}>
        <${Chip} active=${who === 'client'} onClick=${() => setWho('client')}>הלקוח/ה</${Chip}>
        <${Chip} active=${who === 'owner'} onClick=${() => setWho('owner')}>אני</${Chip}>
      </${Chips}>
    </${Field}>
    <${Field} label="הסיבה" hint="לא חובה">
      <${TextArea} voice rows=${2} value=${reason} onChange=${setReason} />
    </${Field}>
  </${Sheet}>`;
}

function PayReminder({ appt, client, settings }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const it = payReminderNow(appt, client, settings || {});
  const last = appt.msgs && appt.msgs['pay-reminder'];
  const lastDay = last && last.via !== 'skip' && last.at && !Number.isNaN(Date.parse(last.at)) ? todayYmd(new Date(last.at)) : null;
  const done = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const s = getStore();
      const row = await s.getAppointment(appt.id);
      await s.patchAppointment(appt.id, markPatch(row, 'pay-reminder', markFor(it, 'manual', new Date().toISOString())));
      setAsking(false);
      toast('סומן שנשלחה');
    } catch (e) { toast(errText(e)); }
    setBusy(false);
  };
  return html`<${Card} class="ac-pay">
    ${lastDay && html`<p class="ac-note">תזכורת תשלום נשלחה ב-${fmtDayMonth(lastDay)}${last.via === 'api' ? ', לבד בוואטסאפ' : ''}</p>`}
    ${it.reason ? html`<${Notice} kind="warn">${it.reason}</${Notice}>`
      : asking
        ? html`<p class="ob-ask">נשלחה ההודעה?</p>
          <${Button} onClick=${done} disabled=${busy}>כן, נשלחה</${Button}>
          <${Button} kind="soft" onClick=${() => setAsking(false)}>לא</${Button}>`
        : html`<${Button} kind="soft" icon="whatsapp" ...${waOpen(waLink(it.to, it.text))}
            onClick=${() => { ownerTouch(syncInfo(), it.to); setAsking(true); }}>תזכורת תשלום בוואטסאפ</${Button}>`}
  </${Card}>`;
}

export default function ApptCard({ params }) {
  const { data, loading } = useData(async (s) => {
    const appt = await s.getAppointment(params.id);
    if (!appt) return { appt: null };
    const [client, settings, services, later, clients] = await Promise.all([s.getClient(appt.clientId), s.getSettings(), s.listServices(),
      s.listAppointments({ from: appt.date }), s.listClients()]);
    const nextAppt = futureAppts(later, clients, { date: appt.date, min: appt.startMin }, { exceptId: appt.id }).nextFor(appt.clientId);
    return { appt, client, settings, nextAppt, products: services.filter((x) => x.kind === 'product'), seriesIds: seriesIdsOf(services) };
  }, [params.id]);

  const [tillOpen, setTillOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [visitNote, setVisitNote] = useState('');
  const [nextStep, setNextStep] = useState('');
  const inited = useRef(null);

  const appt = data && data.appt;

  useEffect(() => {
    if (appt && inited.current !== appt.id) {
      inited.current = appt.id;
      setVisitNote(appt.visitNote || '');
      setNextStep(appt.nextStep || '');
    }
  }, [appt && appt.id]);

  const dirty = !!appt && inited.current === appt.id
    && (visitNote !== (appt.visitNote || '') || nextStep !== (appt.nextStep || ''));

  const gone = useRef(false);
  const guard = useRef({ on: false, dropping: false });
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  useEffect(() => () => { gone.current = true; }, []);

  useEffect(() => {
    if (!dirty) return undefined;
    const g = guard.current;
    const push = () => { history.pushState({ ...(history.state || {}), sheet: undefined, guard: 1 }, ''); g.on = true; };
    push();
    const onPop = async () => {
      if (g.dropping || !g.on) return;
      if (history.state && history.state.guard) return; // נסגרה חלונית שישבה מעל
      g.on = false;
      const leave = await confirmSheet({ title: 'לצאת בלי לשמור את ההערה?', ok: 'לצאת', cancel: 'להישאר', danger: true });
      await settle();
      if (leave) routerBack(FALLBACK); else push();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (!gone.current && g.on && history.state && history.state.guard) { g.on = false; history.back(); }
    };
  }, [dirty]);

  const dropGuard = () => new Promise((resolve) => {
    const g = guard.current;
    if (!g.on || !(history.state && history.state.guard)) { resolve(); return; }
    g.on = false;
    g.dropping = true;
    const fin = () => { window.removeEventListener('popstate', fin); g.dropping = false; resolve(); };
    window.addEventListener('popstate', fin);
    setTimeout(fin, 400);
    history.back();
  });

  const leaveThen = async (fn) => {
    if (dirtyRef.current) {
      const ok = await confirmSheet({ title: 'לצאת בלי לשמור את ההערה?', ok: 'לצאת', cancel: 'להישאר', danger: true });
      if (!ok) return;
      await new Promise((r) => setTimeout(r, 80));
      await new Promise((r) => afterPendingPop(r));
      await dropGuard();
    }
    fn();
  };
  const link = (path) => (e) => { e.preventDefault(); leaveThen(() => go(path)); };
  const nextBtn = () => (data && data.nextAppt
    ? html`<p class="ac-note">${nextApptLine(data.nextAppt)}</p>`
    : html`<${Button} kind="soft" href=${nextApptPath(appt)} onClick=${link(nextApptPath(appt))}>לקבוע את התור הבא</${Button}>`);

  const act = async (fn, okText) => {
    try {
      await fn();
      if (okText) toast(okText);
    } catch (e) { toast(errText(e)); }
  };
  const setStatus = (st) => act(() => getStore().setAppointmentStatus(appt.id, st));
  const approve = () => act(() => getStore().setAppointmentStatus(appt.id, 'booked'), 'התור אושר');
  const review = () => {
    const at = new Date().toISOString();
    return act(() => getStore().patchAppointment(appt.id, { needsReview: false, reviewedAt: at, seenAt: appt.seenAt || at }), 'התור אושר, וההודעות ללקוח/ה ייצאו כרגיל');
  };
  const called = () => act(() => getStore().patchAppointment(appt.id, { calledAt: new Date().toISOString() }));
  const setCall = (patch) => act(() => getStore().patchAppointment(appt.id, patch), 'נשמר');

  const cancel = async (who, reason) => {
    if (!who || cancelBusy) return;
    setCancelBusy(true);
    try {
      await getStore().setAppointmentStatus(appt.id, 'cancelled', { cancelledBy: who, reason });
    } catch (e) { toast(errText(e)); setCancelBusy(false); return; }
    setCancelBusy(false);
    setCancelOpen(false);
    toast('התור בוטל');
    await settle();
    leaveThen(() => routerBack(FALLBACK));
  };

  const restore = async () => {
    if (!(await confirmRestore(appt))) return;
    act(() => getStore().setAppointmentStatus(appt.id, 'booked'), 'התור הוחזר ליומן');
  };

  const reopen = async () => {
    const ok = await confirmSheet({ title: 'לפתוח את התור מחדש?', ok: 'פתיחה מחדש', cancel: 'חזרה', danger: true });
    if (ok) act(() => getStore().reopenFree(appt.id), 'התור נפתח מחדש');
  };

  const unpay = async () => {
    const ok = await confirmSheet({ title: 'לבטל את רישום התשלום?', text: unpayWarning(appt) || undefined, ok: 'ביטול התשלום', cancel: 'חזרה', danger: true });
    if (ok) act(() => getStore().unpayAppointment(appt.id), 'התשלום בוטל');
  };

  const saveNote = () => act(() => getStore().patchAppointment(appt.id, { visitNote, nextStep }), 'ההערה נשמרה');

  const head = { title: 'פרטי', em: 'התור', back: true, backTo: FALLBACK };

  if (loading && !data) return html`<${Page} ...${head}><${Loader} /></${Page}>`;
  if (!appt) {
    return html`<${Page} ...${head}>
      <${Empty} text="התור לא נמצא" />
      <${Button} kind="soft" onClick=${() => routerBack(FALLBACK)}>חזרה</${Button}>
    </${Page}>`;
  }

  const { client, settings } = data;
  const st = appt.status;
  const cancelled = st === 'cancelled';
  const paid = st === 'paid';
  const free = st === 'free';
  const open = !cancelled && !paid && !free;
  const callOn = callReminderOn(appt, client);
  const discount = apptDiscount(appt);
  const phone = client && client.phone;
  const digits = String(phone || '').replace(/\D/g, '');
  const p = appt.payment;

  return html`<${Page} ...${head} onBack=${() => leaveThen(() => routerBack(FALLBACK))}>
    <${Card}>
      ${client
        ? html`<a class="ac-name" href=${'#/client/' + client.id} onClick=${link('/client/' + client.id)}>
          <span class="ac-name-text">${client.name}</span>
          <span class="ac-name-chev" aria-hidden="true"><${Icon} name="chevronEnd" size=${20} /></span>
        </a>`
        : html`<span class="ac-name">לקוח/ה שנמחק/ה</span>`}
      ${forLine(appt) && html`<div class="ac-for is-usertext">${forLine(appt)}</div>`}
      ${phone && html`<div class="ac-phone">
        <span class="ac-phone-num" dir="ltr">${formatPhone(phone)}</span>
        <${IconButton} icon="phone" label="חיוג" href=${'tel:' + phone} />
        <${IconButton} icon="whatsapp" label="וואטסאפ" ...${waOpen('https://wa.me/' + digits)} onClick=${() => ownerTouch(syncInfo(), phone)} />
      </div>`}
      <div class="ac-when">
        <span class="ac-when-day">${fmtDateLong(appt.date)}</span>
        <span class="ac-when-time">${fmtTime(appt.startMin)} עד ${fmtTime(apptEnd(appt))} · ${fmtDuration(appt.durationMin)}</span>
      </div>
      <div class="ac-items">
        ${(appt.items || []).map((it, i) => html`<div class="ac-item" key=${i}>
          <${Dot} color=${it.color} />
          <span class="ac-item-name">${itemLabel(it)}</span>
          <${Money} value=${it.price} />
        </div>`)}
      </div>
      <div class="ac-total"><span>סה"כ</span><${Money} value=${apptTotal(appt)} /></div>
      ${discount > 0 && html`<div class="ac-sub-line"><span>הנחה ${fmtMoney(discount)}</span></div>`}
      <div class="ac-badges">
        <${StatusBadge} status=${st} />
        ${appt.source === 'online' && html`<${Tag}>נקבע באתר</${Tag}>`}
      </div>
      ${appt.note && html`<p class="ac-note is-usertext">${appt.note}</p>`}
      ${cancelled && html`<p class="ac-note">בוטל על ידי ${CANCELLED_BY[appt.cancelledBy] || 'לא ידוע'}</p>`}
      ${cancelled && appt.cancelReason && html`<p class="ac-note is-usertext">הסיבה: ${appt.cancelReason}</p>`}
    </${Card}>

    ${open && appt.date >= todayYmd() && html`<${Card} class=${callOn && !appt.calledAt ? 'ac-call is-due' : 'ac-call'}>
      <${Toggle} label="להתקשר לתזכורת" hint="במקום התזכורות בוואטסאפ, תופיע לך תזכורת להתקשר במסך הבית."
        checked=${callOn} onChange=${(v) => setCall({ callReminder: v })} />
      ${callOn && html`<${Field} label="מתי להתקשר" hint=${'התזכורת תופיע ב' + fmtDateLong(callDate(appt))}>
        <${Select} value=${callDaysOf(appt)} onChange=${(v) => setCall({ callDaysBefore: v })} options=${CALL_DAYS} />
      </${Field}>`}
      ${callOn && (appt.calledAt
        ? html`<p class="ac-note">סומן שהתקשרת</p>`
        : html`<${Button} kind="soft" class="ac-callbtn" icon="phone" onClick=${called}>התקשרתי</${Button}>`)}
    </${Card}>`}

    ${open && st !== 'pending' && st !== 'noshow' && isPast(appt, todayYmd(), nowMin()) && html`<${PayReminder} appt=${appt} client=${client} settings=${settings} />`}

    ${st === 'pending' && html`<${Button} onClick=${approve}>אישור התור</${Button}>`}
    ${appt.needsReview === true && st !== 'cancelled' && html`<${Notice} kind="warn" icon="check">${REVIEW_LINE}</${Notice}>
      <${Button} onClick=${review}>אישור התור</${Button}>`}

    ${open && html`<div class="ac-actions">
      <${Chips}>${CHIP_STATUSES.map((k) => html`<${Chip} key=${k} active=${st === k} onClick=${() => st !== k && setStatus(k)}>${STATUS[k].label}</${Chip}>`)}</${Chips}>
      <${Button} onClick=${() => setTillOpen(true)}>לקופה</${Button}>
      <${Button} kind="soft" href=${'/appt/' + appt.id + '/edit'} onClick=${link('/appt/' + appt.id + '/edit')}>עריכה</${Button}>
      <${Button} kind="danger" onClick=${() => setCancelOpen(true)}>ביטול התור</${Button}>
    </div>`}

    ${paid && html`<div class="ac-actions">
      <p class="ac-paid">שולם · ${p ? p.method : ''} · ${fmtMoney(p ? p.amount : apptTotal(appt))}${p && p.tip > 0 ? ' · טיפ ' + fmtMoney(p.tip) : ''}</p>
      ${invoiceNoOf(appt) && html`<p class="ac-note">מספר החשבונית: ${invoiceNoOf(appt)}${appt.invoice && appt.invoice.url ? html` · <a href=${appt.invoice.url} target="_blank" rel="noopener">לחשבונית</a>` : ''}</p>`}
      ${nextBtn()}
      <${Button} kind="danger" onClick=${unpay}>ביטול התשלום</${Button}>
    </div>`}

    ${free && html`<div class="ac-actions">
      <p class="ac-paid">נסגר ללא תשלום · ${(appt.freeReason && FREE_REASONS[appt.freeReason.kind]) || ''}</p>
      ${appt.freeReason && appt.freeReason.note && html`<p class="ac-note is-usertext">${appt.freeReason.note}</p>`}
      ${nextBtn()}
      <${Button} kind="danger" onClick=${reopen}>פתיחה מחדש</${Button}>
    </div>`}

    ${cancelled && html`<${Button} kind="soft" onClick=${restore}>החזרת התור ליומן</${Button}>`}

    ${!cancelled && html`<${Section} title="הערת טיפול">
      <div class="ac-notes">
        <${TextArea} voice rows=${5} value=${visitNote} onChange=${setVisitNote} aria-label="הערת טיפול" />
        <${Field} label="בפעם הבאה">
          <${TextArea} voice rows=${2} value=${nextStep} onChange=${setNextStep} />
        </${Field}>
        <${Button} kind="soft" disabled=${!dirty} onClick=${saveNote}>שמירת ההערה</${Button}>
      </div>
    </${Section}>`}

    <${CancelSheet} open=${cancelOpen} busy=${cancelBusy} onClose=${() => setCancelOpen(false)} onSubmit=${cancel} />
    <${TillSheet} open=${tillOpen} appt=${appt} client=${data.client} nextAppt=${data.nextAppt} seriesIds=${data.seriesIds} methods=${methodsOn(settings, todayYmd())} growOn=${growPayOn(settings, syncInfo())} products=${data.products} onClose=${() => setTillOpen(false)} />
  </${Page}>`;
}
