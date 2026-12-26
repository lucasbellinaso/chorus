// Reads the PT, EN and ES message catalogs and finds on-screen text that
// belongs to a language other than the one chosen.
import { readFileSync } from 'node:fs';
import { REPO } from './lib.mjs';

export const LOCALES = ['pt', 'en', 'es'];

function load(locale) {
  const src = readFileSync(`${REPO}src/i18n/${locale}.ts`, 'utf8');
  const out = {};
  const re = /^\s*'([\w.]+)':\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"),?\s*$/gm;
  for (let m; (m = re.exec(src)); ) out[m[1]] = JSON.parse(m[2].startsWith("'") ? `"${m[2].slice(1, -1).replace(/\\'/g, "'").replace(/"/g, '\\"')}"` : m[2]);
  return out;
}
export const catalogs = Object.fromEntries(LOCALES.map((l) => [l, load(l)]));

const pattern = (template) => new RegExp(`^${template.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{\w+\\\}/g, '[\\s\\S]*?')}$`);
// A template that is only placeholders ("{composer}") would match anything.
const meaningful = (template) => template.replace(/\{\w+\}/g, '').replace(/[\s·:,.\-–—()]/g, '').length >= 3;

/** Strings ({ text, where }) that match another locale's message and none of target's. */
export function foreignStrings(strings, target) {
  const own = Object.values(catalogs[target]).filter(meaningful).map(pattern);
  const found = new Map();
  for (const s of strings) {
    if (own.some((re) => re.test(s.text))) continue;
    for (const other of LOCALES) {
      if (other === target) continue;
      const hit = Object.entries(catalogs[other]).find(([key, value]) => value !== catalogs[target][key] && (value.includes('{') ? meaningful(value) && pattern(value).test(s.text) : value === s.text));
      if (hit) {
        found.set(hit[0] + s.text, { ...s, key: hit[0], from: other });
        break;
      }
    }
  }
  return [...found.values()];
}

/** Every text node and labelling attribute outside the drawn score. */
export function collectStrings() {
  const out = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (el.closest('svg, .sheet')) continue;
    for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) out.push({ where: `${el.tagName.toLowerCase()}.${el.className}`, text: n.textContent.trim() });
    for (const a of ['aria-label', 'title', 'placeholder', 'aria-valuetext', 'alt']) {
      const v = el.getAttribute(a);
      if (v) out.push({ where: `${el.tagName.toLowerCase()}.${el.className}@${a}`, text: v.trim() });
    }
  }
  out.push({ where: 'document.title', text: document.title });
  return out;
}
