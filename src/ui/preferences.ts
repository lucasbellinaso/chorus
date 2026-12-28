// What a singer likes, remembered on the phone across songs: their voice,
// what it does (Destacar / Só a minha voz), whether instruments play and the
// metronome. Kept in localStorage only. A song's own saved choices (in
// Minhas músicas) and a link's voices come first; nothing a link carries is
// ever written here, only what the singer taps.
import type { MetronomeSettings } from '../audio/player';
import { voiceKind, type VoiceKind } from './voice-select';

export interface Preferences {
  /** The voice last chosen: its kind (tenor…) and name as shown ("Tenor 2"). */
  voice?: { kind: VoiceKind | null; name: string };
  mode?: 'highlight' | 'only';
  instrumentsOn?: boolean;
  /** "Ouvir outras vozes" with "Só a minha voz". */
  hearOthers?: boolean;
  /** Display written pitch names below vocal notes. */
  noteNames?: boolean;
  /** Show the tuner panel; never persist microphone activation. */
  tuner?: boolean;
  metronome?: Partial<MetronomeSettings>;
}

const KEY = 'chorus.preferences';

const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Number or roman numeral after the voice name ("Tenor 2" -> "2", "Bass II" -> "2"). */
function division(name: string): string {
  const match = /(\d+|\b[ivx]+)\s*$/i.exec(name.trim());
  if (!match) return '';
  const value = match[1]!.toLowerCase();
  const roman: Record<string, string> = { i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6' };
  return /^\d+$/.test(value) ? value : (roman[value] ?? value);
}

/**
 * The part of a new score that matches the singer's voice: the same kind
 * (a tenor picks Tenor, Tenore or Tenor 1), the same division when the
 * score divides it, else the first of that kind. A name that is no common
 * voice must match exactly. None when the score has no such voice.
 */
export function matchVoice(parts: ReadonlyArray<{ id: string; name: string }>, voice: Preferences['voice']): string | undefined {
  if (!voice) return undefined;
  if (!voice.kind) return parts.find((p) => plain(p.name) === plain(voice.name))?.id;
  const same = parts.filter((p) => voiceKind(p.name) === voice.kind);
  if (same.length === 0) return undefined;
  const wanted = division(voice.name);
  return (same.find((p) => plain(p.name) === plain(voice.name)) ?? same.find((p) => division(p.name) === wanted) ?? same[0])!.id;
}

/** Reads the preferences, or none when storage is blocked or holds junk. */
export function loadPreferences(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): Preferences {
  try {
    const value = JSON.parse(storage?.getItem(KEY) ?? '{}') as unknown;
    return value && typeof value === 'object' ? (value as Preferences) : {};
  } catch {
    return {};
  }
}

/** Merges a change into the stored preferences and returns them. */
export function savePreferences(change: Preferences, storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = globalThis.localStorage): Preferences {
  const next = { ...loadPreferences(storage), ...change };
  try {
    storage?.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage blocked: the choice still holds for this visit */
  }
  return next;
}

/** Forgets every preference ("Restaurar padrões"). */
export function clearPreferences(storage: Pick<Storage, 'removeItem'> | undefined = globalThis.localStorage): void {
  try {
    storage?.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
