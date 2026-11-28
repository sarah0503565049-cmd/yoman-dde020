
import { html } from '../../vendor/preact-htm.js';
import { IconButton, NumberInput, Money, Dot, fmtMoney } from '../ui/bits.js';
import { isProductItem, unitPriceOf, withQty, withUnitPrice, itemDiscount, fmtPct, QTY_MAX } from '../lib/model.js';

export function TillLine({ item, locked, onChange, onCommit, onRemove }) {
  const prod = isProductItem(item);
  const qty = Math.max(1, Math.round(Number(item.qty) || 1));
  const disc = itemDiscount(item);
  const name = item.name || '';
  const priceField = prod
    ? html`<${NumberInput} value=${unitPriceOf(item)} suffix="₪" aria-label=${'מחיר ליחידה, ' + name} disabled=${locked}
        onChange=${(v) => onChange(withUnitPrice(item, v))} onBlur=${onCommit} />`
    : html`<${NumberInput} value=${item.price} suffix="₪" aria-label=${'מחיר, ' + name} disabled=${locked}
        onChange=${(v) => onChange({ ...item, price: v == null ? 0 : v })} onBlur=${onCommit} />`;

  return html`<div class=${'till-line' + (prod ? ' is-product' : '')}>
    <div class="till-line-head">
      <${Dot} color=${item.color} />
      <span class="till-line-name">${name}</span>
      ${prod && !locked && onRemove && html`<${IconButton} icon="close" label=${'הסרת ' + name} kind="plain" onClick=${onRemove} />`}
    </div>
    <div class="till-line-row">
      ${prod && html`<div class="qty" role="group" aria-label="כמות">
        <${IconButton} icon="minus" label="יחידה אחת פחות" disabled=${locked || qty <= 1} onClick=${() => onChange(withQty(item, qty - 1), true)} />
        <span class="qty-n" aria-live="polite">${qty}</span>
        <${IconButton} icon="plus" label="עוד יחידה" disabled=${locked || qty >= QTY_MAX} onClick=${() => onChange(withQty(item, qty + 1), true)} />
      </div>`}
      <div class="till-line-price">${priceField}</div>
      ${prod && html`<${Money} class="till-line-sum" value=${item.price} />`}
    </div>
    ${disc.amount > 0 && html`<p class="till-line-disc">מחירון ${fmtMoney(disc.list)} · הנחה ${fmtPct(disc.pct)}</p>`}
  </div>`;
}
