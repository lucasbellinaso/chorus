// Which voices are chosen. Each voice button turns its voice on or off;
// with none on, every voice is heard and drawn alike. Pure, so it is tested
// alone.
import { DEFAULT_MIX } from '../audio/mixer';

/** Tapping a voice turns it on or off, keeping score order. */
export function toggleVoice(selected: readonly string[], partId: string, allIds: readonly string[]): string[] {
  const next = selected.includes(partId) ? selected.filter((id) => id !== partId) : [...selected, partId];
  return allIds.filter((id) => next.includes(id));
}

/**
 * Shorter form of a part name for a narrow button: each word longer than
 * six letters keeps its first four (five when it has eight or more) and a
 * full stop, so "Soprano I" becomes "Sopr. I" and "Contralto" "Contr.".
 * Never a single letter. The full name stays as the button's spoken label.
 */
export function shortPartName(name: string): string {
  return name
    .split(/(\s+)/)
    .map((word) => (/^\p{L}{7,}$/u.test(word) ? `${word.slice(0, word.length >= 8 ? 5 : 4)}.` : word))
    .join('');
}

/**
 * A shorter name for a voice button when the row is a little too long:
 * "Solista — soprano/contralto" reads "Solo S/C", "Solista — tenor/barítono"
 * reads "Solo T/Br"; other long words are cut as in shortPartName.
 */
export function compactPartName(name: string): string {
  const words = name
    .replace(/\s+[—–-]\s+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const plain = word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
      if (/^(solista|solistas|solo|soli|soloist|soloists)$/.test(plain)) return 'Solo';
      if (word.includes('/')) return word.split('/').map(voiceLetter).join('/');
      return shortPartName(word);
    });
  return words.join(' ');
}

/** "soprano" → S, "barítono" → Br, "mezzo" → Mz; other words as they are. */
function voiceLetter(word: string): string {
  const kind = voiceKind(word);
  if (!kind) return word;
  if (kind === 'baritone') return 'Br';
  if (kind === 'mezzo') return 'Mz';
  return word.charAt(0).toUpperCase();
}

export type VoiceKind = 'soprano' | 'mezzo' | 'alto' | 'tenor' | 'baritone' | 'bass';

const VOICE_WORDS: Array<[VoiceKind, RegExp]> = [
  ['mezzo', /^(mezzo[- ]?soprano|mezzo)\b/],
  ['soprano', /^(soprano|soprani|sopran)\b/],
  ['alto', /^(contralto|alto|altos|contralti)\b/],
  ['tenor', /^(tenor|tenores|tenors|tenore|tenori)\b/],
  ['baritone', /^(baritone|baritono|baritonos|bariton|baritones)\b/],
  ['bass', /^(bass|basses|baixo|baixos|bajo|bajos|basso|bassi)\b/],
];

/**
 * Part name shown on a voice button, in the app's language when the score
 * uses a common voice name ("Alto" reads "Contralto" in Portuguese, "Bass"
 * reads "Baixo"), keeping any numbering after it ("Soprano II"). Other
 * names are shown as written in the score.
 */
export function displayPartName(name: string, voiceName: (kind: VoiceKind) => string): string {
  const trimmed = name.trim();
  const plain = trimmed.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  for (const [kind, pattern] of VOICE_WORDS) {
    const match = pattern.exec(plain);
    if (match) return `${voiceName(kind)}${trimmed.slice(match[0].length)}`;
  }
  return trimmed;
}

/** Common voice a part name stands for, if any ("Tenore II" is a tenor). */
export function voiceKind(name: string): VoiceKind | null {
  const plain = name.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  for (const [kind, pattern] of VOICE_WORDS) if (pattern.test(plain)) return kind;
  return null;
}

const VOICE_LETTERS: Record<VoiceKind, string> = { soprano: 'S', mezzo: 'Mz', alto: 'A', tenor: 'T', baritone: 'Br', bass: 'B' };

/**
 * Labels for the narrow voice column of a phone held sideways: S, A, T, B
 * for the choir voices (A for alto or contralto, Br for baritone, Mz for
 * mezzo), keeping a number after the name ("Soprano 2" is "S2", "Tenor II"
 * is "TII"). Other names take their first letter, or two where two names
 * would share one.
 */
export function voiceInitials(names: readonly string[]): string[] {
  const plain = (word: string) => word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const parts = names.map((name) => {
    const words = name.trim().split(/\s+/);
    const kind = voiceKind(name);
    // Words after the voice name: numbers and roman numerals as written,
    // other words by their first letter.
    const rest = kind ? words.slice(1) : words.slice(1).filter((word) => /^(\d+|[IVX]+)$/i.test(word));
    const suffix = rest.map((word) => (/^(\d+|[IVX]+)$/i.test(word) ? word.toUpperCase() : (word[0] ?? '').toUpperCase())).join('');
    return { kind, first: words[0] ?? '', suffix };
  });
  const taken = new Set(parts.filter((p) => p.kind).map((p) => VOICE_LETTERS[p.kind as VoiceKind]));
  return parts.map(({ kind, first, suffix }) => {
    let head = kind ? VOICE_LETTERS[kind] : (first[0] ?? '?').toUpperCase();
    if (!kind) {
      const rivals = parts.filter((p) => !p.kind && plain(p.first) !== plain(first) && (p.first[0] ?? '').toUpperCase() === head);
      if (taken.has(head) || rivals.length > 0) {
        const next = /[bcdfghjklmnpqrstvwxyz]/.exec(plain(first).slice(1));
        head += next ? next[0] : plain(first).slice(1, 2);
      }
    }
    return `${head}${suffix}`.slice(0, 4);
  });
}

/** Columns of the voice row: one row up to four voices, else two balanced rows. */
export function voiceColumns(count: number): number {
  return count <= 4 ? Math.max(count, 1) : Math.ceil(count / 2);
}

/** Whether a voice button shows as on. */
export function isVoiceOn(selected: readonly string[], partId: string): boolean {
  return selected.includes(partId);
}

/**
 * What the chosen voices do. highlight: they are heard in front with the
 * lead sound and the others stay, softer and dimmed. only: just they are
 * drawn and sung (instruments still play, undrawn). none: all alike.
 */
export type VoiceMode = 'none' | 'highlight' | 'only';

export interface VoiceChoice {
  /** Singing parts, in score order. */
  voiceIds: readonly string[];
  /** Instrumental parts, in score order. */
  instrumentIds: readonly string[];
  /** Chosen voices ("my voice"); empty means none chosen. */
  selected: readonly string[];
  mode: VoiceMode;
  /** The "Instrumentos" button. */
  instrumentsOn: boolean;
  /** Choices made per instrument in the settings, which win over the mode. */
  instrumentSettings?: Readonly<Record<string, InstrumentSetting>>;
  /**
   * "Ouvir outras vozes" in the settings: with "only", the other voices are
   * still heard, softer, as with "highlight", while just the chosen ones
   * are drawn.
   */
  hearOthers?: boolean;
}

/**
 * One instrument's row in the settings: its volume, whether it plays and
 * whether it is drawn (a conductor playing the piano part wants to see it,
 * even with "Só a minha voz"). Unset means as the mode has it.
 */
export interface InstrumentSetting {
  gain?: number;
  play?: boolean;
  show?: boolean;
}

/** Volume of a chosen voice and of the others while one is highlighted. */
export const SELECTED_GAIN = 1;
export const OTHER_GAIN = 0.3;
/** Instruments with no voice chosen: about 65 % of a voice's volume. */
export const INSTRUMENT_GAIN = Math.round(DEFAULT_MIX.gain * 0.65 * 100) / 100;

/** The mode in force: none while no voice is chosen. */
export function activeMode(choice: Pick<VoiceChoice, 'selected' | 'mode'>): VoiceMode {
  return choice.selected.length ? choice.mode : 'none';
}

/**
 * Mode after a tap on a voice: choosing the first voice turns on
 * "highlight", so one tap already brings that voice forward; with no voice
 * left chosen, both modes are off.
 */
export function modeAfterVoiceTap(before: readonly string[], after: readonly string[], mode: VoiceMode): VoiceMode {
  if (after.length === 0) return 'none';
  return before.length === 0 ? 'highlight' : mode;
}

/** Tap on a mode button: turns it on, or off when it was on. */
export function toggleMode(mode: VoiceMode, tapped: Exclude<VoiceMode, 'none'>): VoiceMode {
  return mode === tapped ? 'none' : tapped;
}

/**
 * Volume and mute of every part. With no voice chosen the instruments play
 * softer than the voices (INSTRUMENT_GAIN), so the singing stays on top.
 * "highlight" brings the chosen voices
 * forward and sets the other voices and the instruments softer, so the
 * chosen voice stands out over the accompaniment. "only"
 * silences the other voices and keeps the instruments at their usual level,
 * as the only accompaniment left, unless "hearOthers" is set: then it sounds
 * like "highlight". The instruments' own button mutes them.
 */
export function voiceMix(choice: VoiceChoice): Record<string, { gain: number; mute: boolean }> {
  const active = activeMode(choice);
  const mode = active === 'only' && choice.hearOthers ? 'highlight' : active;
  const out: Record<string, { gain: number; mute: boolean }> = {};
  for (const id of choice.voiceIds) {
    const chosen = choice.selected.includes(id);
    if (mode === 'none') out[id] = { gain: DEFAULT_MIX.gain, mute: false };
    else out[id] = { gain: chosen ? SELECTED_GAIN : OTHER_GAIN, mute: mode === 'only' && !chosen };
  }
  const instrumentGain = mode === 'highlight' ? OTHER_GAIN : mode === 'only' ? DEFAULT_MIX.gain : INSTRUMENT_GAIN;
  for (const id of choice.instrumentIds) {
    const own = choice.instrumentSettings?.[id];
    out[id] = { gain: own?.gain ?? instrumentGain, mute: !choice.instrumentsOn || own?.play === false };
  }
  return out;
}

/** Voices that get the lead (clarinet) sound. */
export function leadVoices(choice: VoiceChoice): string[] {
  return activeMode(choice) === 'none' ? [] : [...choice.selected];
}

/** Parts left undimmed in the score, or null for no dimming. */
export function emphasizedPartIds(choice: VoiceChoice): string[] | null {
  return activeMode(choice) === 'highlight' ? [...choice.selected, ...choice.instrumentIds] : null;
}

/**
 * Parts drawn in the score, or null for every part. "only" draws just the
 * chosen voices (the instruments are heard, not drawn), unless an
 * instrument is set to show. The PDF holds the chosen voices (all when none
 * is chosen) plus the instruments that are on, as the settings say.
 */
export function shownPartIds(choice: VoiceChoice, forPdf = false): string[] | null {
  const any = choice.selected.length > 0;
  const only = activeMode(choice) === 'only';
  const voices = any && (forPdf || only) ? choice.selected : choice.voiceIds;
  const instruments = choice.instrumentsOn ? choice.instrumentIds.filter((id) => choice.instrumentSettings?.[id]?.show ?? (forPdf || !only)) : [];
  const ids = [...choice.voiceIds.filter((id) => voices.includes(id)), ...instruments];
  return ids.length === choice.voiceIds.length + choice.instrumentIds.length ? null : ids;
}
