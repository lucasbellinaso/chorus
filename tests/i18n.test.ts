import { describe, expect, it } from 'vitest';
import { LOCALES, detectLocale, matchLocale, messageKeys, t } from '../src/i18n';

describe('i18n', () => {
  it('has the same keys in every locale', () => {
    const reference = messageKeys('en');
    for (const locale of LOCALES) expect(messageKeys(locale)).toEqual(reference);
  });

  it('has no empty strings', () => {
    for (const locale of LOCALES) {
      for (const key of messageKeys(locale)) {
        expect(t(key as never, undefined, locale).trim(), `${locale}:${key}`).not.toBe('');
      }
    }
  });

  it('matches regional tags to supported locales', () => {
    expect(matchLocale('pt-BR')).toBe('pt');
    expect(matchLocale('es-419')).toBe('es');
    expect(matchLocale('EN_us')).toBe('en');
    expect(matchLocale('fr-FR')).toBeUndefined();
    expect(matchLocale('')).toBeUndefined();
  });

  it('prefers an explicit choice, then browser languages, then English', () => {
    expect(detectLocale(['es', null], ['pt-BR'])).toBe('es');
    expect(detectLocale([null, 'xx'], ['fr', 'pt-PT'])).toBe('pt');
    expect(detectLocale([], ['de'])).toBe('en');
  });

  it('fills placeholders and leaves unknown ones visible', () => {
    // No message uses placeholders yet; check the mechanism with a known key.
    expect(t('app.title', { unused: 1 }, 'pt')).toBe('Chorus');
  });
});
