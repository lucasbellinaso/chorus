// Which voices are chosen. An empty list means all voices ("Todas"), and
// then every voice button shows as selected. Pure, so it is tested alone.
import { DEFAULT_MIX } from '../audio/mixer';

/**
 * Tapping a voice. From "all", it picks just that voice (a singer choosing
 * their part). Otherwise it adds or removes the voice; choosing every voice,
 * or none, goes back to "all".
 */
export function toggleVoice(selected: readonly string[], partId: string, allIds: readonly string[]): string[] {
  if (selected.length === 0) return [partId];
  const next = selected.includes(partId) ? selected.filter((id) => id !== partId) : [...selected, partId];
  if (next.length === 0 || allIds.every((id) => next.includes(id))) return [];
  return allIds.filter((id) => next.includes(id)); // keep score order
}

/** Whether a voice button shows as selected. */
export function isVoiceOn(selected: readonly string[], partId: string): boolean {
  return selected.length === 0 || selected.includes(partId);
}

export interface VoiceChoice {
  /** Singing parts, in score order. */
  voiceIds: readonly string[];
  /** Instrumental parts, in score order. */
  instrumentIds: readonly string[];
  /** Chosen voices; empty means all. */
  selected: readonly string[];
  /** "Só a minha voz": only the chosen voices are drawn and sung. */
  onlyMine: boolean;
  /** The "Instrumentos" button. */
  instrumentsOn: boolean;
}

/** Volume of a chosen voice and of the others while a voice is chosen. */
export const SELECTED_GAIN = 1;
export const OTHER_GAIN = 0.3;

/**
 * Sound of each singing part. Choosing voices brings them forward (the
 * others stay, softer); with "Só a minha voz" the other voices are silent.
 * Instruments follow only their own button, so they keep playing.
 */
export function voiceMix(choice: VoiceChoice): Record<string, { gain: number; mute: boolean }> {
  const out: Record<string, { gain: number; mute: boolean }> = {};
  const any = choice.selected.length > 0;
  for (const id of choice.voiceIds) {
    const chosen = choice.selected.includes(id);
    out[id] = { gain: !any ? DEFAULT_MIX.gain : chosen ? SELECTED_GAIN : OTHER_GAIN, mute: any && choice.onlyMine && !chosen };
  }
  return out;
}

/**
 * Parts drawn in the score, or null for every part. Choosing voices keeps
 * every staff (the others are only dimmed). "Só a minha voz" draws just the
 * chosen voices, without the instruments, which are still heard. The PDF
 * holds the chosen voices plus the instruments when they are on.
 */
export function shownPartIds(choice: VoiceChoice, forPdf = false): string[] | null {
  const any = choice.selected.length > 0;
  const voices = any && (forPdf || choice.onlyMine) ? choice.selected : choice.voiceIds;
  const instruments = choice.instrumentsOn && (forPdf || !(any && choice.onlyMine)) ? choice.instrumentIds : [];
  const ids = [...choice.voiceIds.filter((id) => voices.includes(id)), ...instruments];
  return ids.length === choice.voiceIds.length + choice.instrumentIds.length ? null : ids;
}
