// Centralized translations. UI code asks for strings by key through t();
// no user-visible text is hardcoded in components.
import { en, type MessageKey, type Messages } from './en';
import { es } from './es';
import { pt } from './pt';

export type { MessageKey } from './en';

export const LOCALES = ['pt', 'en', 'es'] as const;
export type Locale = (typeof LOCALES)[number];

export const LOCALE_NAMES: Record<Locale, string> = {
  pt: 'Português',
  en: 'English',
  es: 'Español',
};

const catalogs: Record<Locale, Messages> = { pt, en, es };

const FALLBACK: Locale = 'en';
let current: Locale = FALLBACK;

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/** Maps a BCP 47 tag such as "pt-BR" or "es-419" to a supported locale. */
export function matchLocale(tag: string | null | undefined): Locale | undefined {
  if (!tag) return undefined;
  const base = tag.trim().toLowerCase().split(/[-_]/)[0];
  return isLocale(base) ? base : undefined;
}

/**
 * Picks the first supported locale from, in order: an explicit choice
 * (URL parameter or saved setting), then the browser's preferred languages.
 */
export function detectLocale(explicit: Array<string | null | undefined>, preferred: readonly string[]): Locale {
  for (const tag of [...explicit, ...preferred]) {
    const match = matchLocale(tag);
    if (match) return match;
  }
  return FALLBACK;
}

export function setLocale(locale: Locale): void {
  current = locale;
}

export function getLocale(): Locale {
  return current;
}

/** Returns the message for key in the current locale, filling {name} placeholders. */
export function t(key: MessageKey, params?: Record<string, string | number>, locale: Locale = current): string {
  const template = catalogs[locale][key] ?? en[key];
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole,
  );
}

/** Fills every element carrying data-i18n (text) or data-i18n-<attr> (attribute). */
export function applyTranslations(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const key = el.dataset.i18n;
    if (key && key in en) el.textContent = t(key as MessageKey);
  });
  for (const attr of ['aria-label', 'title', 'placeholder'] as const) {
    const dataKey = `data-i18n-${attr}`;
    root.querySelectorAll<HTMLElement>(`[${dataKey}]`).forEach((el) => {
      const key = el.getAttribute(dataKey);
      if (key && key in en) el.setAttribute(attr, t(key as MessageKey));
    });
  }
}

export function messageKeys(locale: Locale): string[] {
  return Object.keys(catalogs[locale]).sort();
}
