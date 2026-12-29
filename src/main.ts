import './ui/styles.css';
import { LOCALES, LOCALE_NAMES, applyTranslations, detectLocale, isLocale, setLocale, t, type Locale } from './i18n';
import { createPitchGraph } from './ui/pitch-graph';
import { graphSelection, PITCH_GRAPH_APP } from './share/pitch-graph-link';
import { mountTrainer, type Trainer } from './ui/trainer';

let trainer: Trainer | undefined;

const LOCALE_STORAGE_KEY = 'chorus.locale';

function readStoredLocale(): string | null {
  try {
    return localStorage.getItem(LOCALE_STORAGE_KEY);
  } catch {
    return null; // storage may be blocked (private mode, embedded views)
  }
}

function storeLocale(locale: Locale): void {
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    /* ignore */
  }
}

function render(locale: Locale): void {
  setLocale(locale);
  document.documentElement.lang = locale === 'pt' ? 'pt-BR' : locale;
  document.title = `${t('app.title')} · ${t('app.tagline')}`;
  applyTranslations(document);
  trainer?.refresh();
}

function init(): void {
  const params = new URLSearchParams(location.search);
  const locale = detectLocale([params.get('lang'), readStoredLocale()], navigator.languages ?? [navigator.language]);

  const select = document.querySelector<HTMLSelectElement>('#lang-select');
  if (select) {
    for (const code of LOCALES) {
      const option = document.createElement('option');
      option.value = code;
      option.textContent = LOCALE_NAMES[code];
      select.append(option);
    }
    select.value = locale;
    select.addEventListener('change', () => {
      if (!isLocale(select.value)) return;
      storeLocale(select.value);
      render(select.value);
    });
  }
  render(locale);

  const app = document.querySelector<HTMLElement>('#app');
  if (app && params.get('app') === PITCH_GRAPH_APP) {
    // Direct miniapp link: do not load a score or request microphone access.
    const graph = createPitchGraph(() => {
      const url = new URL(location.href);
      url.search = ''; url.hash = ''; url.searchParams.set('lang', locale);
      location.assign(url.toString());
    });
    app.replaceChildren(graph.element);
    trainer = { refresh: graph.refresh };
    graph.open(false, graphSelection(location.search));
    document.title = `${t('app.title')} · ${t('graph.title')}`;
  } else if (app) {
    // The header holds the score title and the ⋮ menu; the language choice,
    // and the preview notice move into that menu so the score gets the height
    // of the screen; the licences are in "Sobre o Chorus".
    const extras = ['#lang-label', '#preview-banner']
      .map((selector) => document.querySelector<HTMLElement>(selector))
      .filter((node): node is HTMLElement => node !== null);
    trainer = mountTrainer(app, {
      headerSlot: document.querySelector<HTMLElement>('#header-slot') ?? undefined,
      menuExtras: extras,
      search: location.search,
      hash: location.hash,
      onAddressChange: (search, hash) => history.replaceState(null, '', `${location.pathname}${search}${hash}`),
    });
  }
}

init();

// Offline: the service worker keeps the files already loaded, so the app and
// the songs saved on the phone open without internet (see public/sw.js).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((error) => console.warn('Offline mode unavailable', error));
  });
}
