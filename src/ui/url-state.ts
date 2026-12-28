// Rehearsal settings kept in the page address (query string), so a link can
// reopen the same score, voice, tempo and passage. The fragment after # is
// reserved for scores shared inside the link.

export interface RehearsalSettings {
  /** Path of a score bundled with the site, relative to the page. */
  score?: string;
  /** Part IDs of the selected voices (none: all). Older links carry one. */
  voices?: string[];
  /** Tempo in percent of the written tempo. */
  tempo?: number;
  /** Optional per-rehearsal note name display. */
  noteNames?: boolean;
  /** Requests the tuner panel; capture starts only from an explicit user gesture. */
  tuner?: boolean;
  /** Printed measure numbers of the looped passage. */
  loop?: { from: string; to: string };
}

export const TEMPO_MIN = 25;
export const TEMPO_MAX = 200;

/** Accepts only plain relative paths inside the site (no scheme, host, query or parent folders). */
export function isSafeScorePath(path: string): boolean {
  if (!path || path.length > 200) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('/') || path.startsWith('\\')) return false;
  if (/[?#\\]/.test(path)) return false;
  const segments = path.split('/');
  return segments.every((s) => s !== '' && s !== '.' && s !== '..' && /^[\w .()\-]+$/u.test(s));
}

export function parseSettings(search: string): RehearsalSettings {
  const params = new URLSearchParams(search);
  const settings: RehearsalSettings = {};
  const score = params.get('score');
  if (score && isSafeScorePath(score)) settings.score = score;
  const voices = (params.get('voice') ?? '').split(',').filter((v) => /^[\w.-]{1,40}$/.test(v));
  if (voices.length > 0) settings.voices = [...new Set(voices)].slice(0, 32);
  const tempo = Number.parseInt(params.get('tempo') ?? '', 10);
  if (Number.isInteger(tempo) && tempo >= TEMPO_MIN && tempo <= TEMPO_MAX) settings.tempo = tempo;
  for (const [key, field] of [['notes', 'noteNames'], ['tuner', 'tuner']] as const) {
    const value = params.get(key);
    if (value === '1' || value === '0') settings[field] = value === '1';
  }
  const loop = /^([\w.]{1,12})-([\w.]{1,12})$/.exec(params.get('loop') ?? '');
  if (loop) settings.loop = { from: loop[1]!, to: loop[2]! };
  return settings;
}

/** Writes settings into a query string, keeping unrelated parameters such as lang. */
export function serializeSettings(settings: RehearsalSettings, currentSearch = ''): string {
  const params = new URLSearchParams(currentSearch);
  for (const key of ['score', 'voice', 'tempo', 'loop', 'notes', 'tuner']) params.delete(key);
  if (settings.score) params.set('score', settings.score);
  if (settings.voices?.length) params.set('voice', settings.voices.join(','));
  if (settings.tempo !== undefined && settings.tempo !== 100) params.set('tempo', String(settings.tempo));
  if (settings.noteNames !== undefined) params.set('notes', settings.noteNames ? '1' : '0');
  if (settings.tuner !== undefined) params.set('tuner', settings.tuner ? '1' : '0');
  if (settings.loop) params.set('loop', `${settings.loop.from}-${settings.loop.to}`);
  const text = params.toString();
  return text ? `?${text}` : '';
}
