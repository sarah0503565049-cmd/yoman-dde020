
import { html } from '../../vendor/preact-htm.js';
import { Chip, Chips } from './bits.js';
import { GENDER_LABEL } from '../lib/gender.js';

const SPOKEN = { m: 'זכר', f: 'נקבה' };

export function GenderChips({ value, onChange, disabled }) {
  return html`<${Chips} class="gender-chips">
    ${['m', 'f'].map((g) => html`<${Chip} key=${g} active=${value === g} disabled=${disabled}
      aria-label=${SPOKEN[g]} onClick=${() => onChange(value === g ? null : g)}>${GENDER_LABEL[g]}</${Chip}>`)}
  </${Chips}>`;
}
