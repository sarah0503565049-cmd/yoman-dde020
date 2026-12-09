
import { html, useState, useMemo } from '../../vendor/preact-htm.js';
import { Page, Section, Button, TextInput, List, Row, Card, Empty, Loader, Notice, Money, toast } from '../ui/bits.js';
import { useData } from '../ui/hooks.js';
import { go, replace } from '../router.js';
import { getStore } from '../data/store.js';
import { formatPhone } from '../lib/model.js';
import { sameName } from '../lib/booking.js';
import { fmtDate, todayYmd, nowMin } from '../lib/time.js';
import { planMerge, defaultKeepId, cardHistory } from '../lib/merge-clients.js';
import { matchClient } from './clients.js';

const phoneEl = (p) => html`<bdi dir="ltr">${formatPhone(p)}</bdi>`;
const sinceOf = (c) => (c && c.createdAt && !Number.isNaN(Date.parse(c.createdAt)) ? fmtDate(todayYmd(new Date(c.createdAt))) : '');
const apptsWord = (n) => (n === 0 ? 'בלי תורים' : n === 1 ? 'תור אחד' : `${n} תורים`);

let leaving = false;   // בזמן היציאה המסך לא מציג "לא נמצא" לרגע (הכרטיס כבר בארכיון)
function leaveTo(path, steps = 2) {
  const at = (history.state && history.state.idx) || 0;
  leaving = true;
  if (at < steps) { replace(path); leaving = false; return; }
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    window.removeEventListener('popstate', finish);
    replace(path);
    leaving = false;
  };
  window.addEventListener('popstate', finish);
  setTimeout(finish, 400);
  history.go(-steps);
}

function Choice({ id, label, hint, options, value, onChange }) {
  return html`<div class="field">
    <span class="field-label" id=${id}>${label}</span>
    <div class="card list mg-choice" role="radiogroup" aria-labelledby=${id}>
      ${options.map((o) => {
        const on = o.value === value;
        return html`<button type="button" key=${o.value} role="radio" aria-checked=${on ? 'true' : 'false'}
          class=${'row is-link mg-opt' + (on ? ' is-active' : '')} onClick=${() => onChange(o.value)}>
          <span class="row-start"><span class="mg-radio" aria-hidden="true" /></span>
          <span class="row-main"><span class="row-title">${o.title}</span>${o.sub && html`<span class="row-sub">${o.sub}</span>`}</span>
        </button>`;
      })}
    </div>
    ${hint && html`<p class="field-hint">${hint}</p>`}
  </div>`;
}

function SideCard({ c, h }) {
  const since = sinceOf(c);
  return html`<${Card} class="mg-card">
    <div class="mg-name">${c.name}</div>
    <div class="mg-phone">${phoneEl(c.phone)}</div>
    ${since && html`<div class="mg-since">נפתח ב-${since}</div>`}
    <div class="mg-stats">
      <div class="mg-stat"><span>שולמו</span><b>${h.paid}</b></div>
      <div class="mg-stat"><span>עתידיים</span><b>${h.future}</b></div>
      <div class="mg-stat"><span>בוטלו</span><b>${h.cancelled}</b></div>
      <div class="mg-stat"><span>שולם</span><${Money} value=${h.paidSum} /></div>
    </div>
  </${Card}>`;
}

function Search({ client, clients }) {
  const [q, setQ] = useState('');
  const others = useMemo(() => clients.filter((c) => c.id !== client.id), [clients, client.id]);
  const same = useMemo(() => others.filter((c) => sameName(c.name, client.name)), [others, client.name]);
  const typed = q.trim() !== '';
  const shown = typed ? others.filter((c) => matchClient(c, q)).slice(0, 50) : same;
  const open = (c) => go('/client/' + client.id + '/merge?with=' + encodeURIComponent(c.id));
  const rows = html`<${List}>${shown.map((c) => html`<${Row} key=${c.id} title=${c.name} sub=${phoneEl(c.phone)}
    onClick=${() => open(c)} chevron />`)}</${List}>`;

  return html`<${Page} title="איחוד" em="כרטיסים" back backTo=${'/client/' + client.id}>
    <${Notice} icon="users">
      מחפשים את הכרטיס השני של ${client.name}. במסך הבא רואים את שני הכרטיסים זה לצד זה, ובוחרים איזה טלפון ואיזה שם נשארים.
    </${Notice}>
    <${TextInput} icon="search" value=${q} onChange=${setQ} placeholder="חיפוש לפי שם או טלפון"
      aria-label="חיפוש לפי שם או טלפון" autocomplete="off" enterkeyhint="search" />
    ${typed
      ? (shown.length ? rows : html`<${Empty} text="לא נמצאו לקוחות" />`)
      : (same.length
        ? html`<${Section} title="עם אותו שם">${rows}</${Section}>`
        : html`<${Empty} text="מקלידים שם או טלפון" />`)}
  </${Page}>`;
}

function Confirm({ a, b, apptsA, apptsB }) {
  const all = useMemo(() => [...apptsA, ...apptsB], [apptsA, apptsB]);
  const keepId = useMemo(() => defaultKeepId(a, b, all), [a, b, all]);
  const keep = keepId === a.id ? a : b;
  const drop = keep === a ? b : a;
  const samePhone = a.phone === b.phone;
  const sameNm = sameName(a.name, b.name);
  const [phoneFrom, setPhoneFrom] = useState(samePhone ? keep.id : null);
  const [nameFrom, setNameFrom] = useState(keep.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const today = todayYmd();
  const now = nowMin();
  const hA = cardHistory(apptsA, today, now);
  const hB = cardHistory(apptsB, today, now);
  const count = (c) => (c === a ? hA.total : hB.total);

  let plan = null;
  let blocked = '';
  try {
    plan = planMerge({ keep, drop, appts: all, phoneFrom: phoneFrom || keep.id, nameFrom, at: '', newToken: () => '' });
  } catch (e) {
    blocked = e && e.message ? e.message : 'אי אפשר לאחד את הכרטיסים האלה';
  }
  const leavingPhone = phoneFrom ? (phoneFrom === a.id ? b : a).phone : null;

  const save = async () => {
    if (busy || !phoneFrom || blocked) return;
    setBusy(true);
    setError('');
    try {
      const res = await getStore().mergeClients({ keepId: keep.id, dropId: drop.id, phoneFrom, nameFrom });
      toast(res.moved ? `הכרטיסים אוחדו · ${apptsWord(res.moved)} עברו` : 'הכרטיסים אוחדו');
      leaveTo('/client/' + res.client.id);
    } catch (e) {
      setError(e && e.message ? e.message : 'האיחוד נכשל');
      setBusy(false);
    }
  };

  const footer = html`
    ${!phoneFrom && !blocked && html`<p class="sub mg-foot-note">בוחרים קודם איזה טלפון נשאר</p>`}
    <${Button} onClick=${save} disabled=${busy || !phoneFrom || !!blocked}>איחוד</${Button}>`;

  return html`<${Page} title="איחוד" em="כרטיסים" back backTo=${'/client/' + a.id} footer=${footer}>
    <div class="mg-cards">
      <${SideCard} c=${a} h=${hA} />
      <${SideCard} c=${b} h=${hB} />
    </div>
    ${blocked
      ? html`<${Notice} kind="danger">${blocked}</${Notice}>`
      : html`
        ${!samePhone && html`<${Choice} id="mg-phone" label="איזה טלפון נשאר?" value=${phoneFrom} onChange=${setPhoneFrom}
          hint="אליו יוצאות ההודעות והתזכורות, ולפיו חן מזהה את הלקוח/ה."
          options=${[a, b].map((c) => ({ value: c.id, title: phoneEl(c.phone), sub: sameNm ? apptsWord(count(c)) : c.name }))} />`}
        ${!sameNm && html`<${Choice} id="mg-name" label="איזה שם נשאר?" value=${nameFrom} onChange=${setNameFrom}
          options=${[a, b].map((c) => ({ value: c.id, title: c.name, sub: phoneEl(c.phone) }))} />`}
        ${phoneFrom && plan && html`<${Notice} title="אחרי האיחוד" icon="check">
          <p class="mg-final">${plan.client.name} · ${phoneEl(plan.client.phone)}</p>
          ${hA.total + hB.total > 0 && html`<p>${apptsWord(hA.total + hB.total)} בכרטיס אחד, עם כל התשלומים, ההערות והסימונים שלהם.</p>`}
          ${plan.newLinks > 0 && html`<p>הקישור האישי שנשלח ל-${phoneEl(leavingPhone)} יוחלף בחדש ${plan.newLinks === 1 ? 'בתור הפתוח' : `ב-${plan.newLinks} התורים הפתוחים`}.</p>`}
          ${plan.optOutDropped && html`<p>ההסרה מהודעות הפרסום הגיעה מ-${phoneEl(leavingPhone)}, ולכן היא לא עוברת לכרטיס.</p>`}
          ${plan.client.marketingOptOut && html`<p>בלי הודעות פרסום, כמו שסומן בכרטיס.</p>`}
          <p>הכרטיס השני עובר לארכיון ולא נמחק.</p>
        </${Notice}>`}
      `}
    ${error && html`<p class="field-error" role="alert">${error}</p>`}
  </${Page}>`;
}

export default function ClientMerge({ params, query }) {
  const id = params.id;
  const withId = query && query.with ? query.with : '';
  const { data, loading } = useData(async (s) => {
    const client = await s.getClient(id);
    if (!withId) return { client, clients: client ? await s.listClients() : [] };
    const other = await s.getClient(withId);
    const apptsA = client ? await s.listAppointments({ clientId: id, includeCancelled: true }) : [];
    const apptsB = other ? await s.listAppointments({ clientId: withId, includeCancelled: true }) : [];
    return { client, other, apptsA, apptsB };
  }, [id, withId]);

  if (!data || leaving) {
    return html`<${Page} title="איחוד" em="כרטיסים" back backTo=${'/client/' + id}>${(loading || leaving) && html`<${Loader} />`}</${Page}>`;
  }
  const missing = !data.client || data.client.deletedAt || (withId && (!data.other || data.other.deletedAt));
  if (missing) {
    return html`<${Page} title="איחוד" em="כרטיסים" back backTo="/clients">
      <${Empty} text="הכרטיס לא נמצא, או שכבר אוחד" />
      <${Button} kind="soft" href="/clients">חזרה ללקוחות</${Button}>
    </${Page}>`;
  }
  if (!withId) return html`<${Search} client=${data.client} clients=${data.clients} />`;
  return html`<${Confirm} key=${id + '|' + withId} a=${data.client} b=${data.other} apptsA=${data.apptsA} apptsB=${data.apptsB} />`;
}
