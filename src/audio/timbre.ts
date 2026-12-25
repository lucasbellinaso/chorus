// How each part sounds while some voices are chosen for rehearsal. With no
// choice every part keeps its usual sound. With a choice, the chosen voices
// play with a clarinet sound (a bright synthesized tone until the
// recorded sounds arrive) in the middle of the stereo picture, so the
// line to follow stands out by its sound and not only by its volume; the
// other voices get a soft, round tone set a little to the left and right.
// Accompaniment keeps its own sound (an accompanying piano stays a darker,
// quieter piano, so it is not mistaken for the chosen voice).
import type { Part } from '../model/score';

export type Timbre = 'normal' | 'lead' | 'background';

export interface PartSound {
  timbre: Timbre;
  /** Stereo position, -1 (left) to 1 (right). */
  pan: number;
}

const BACKGROUND_PAN = 0.4;

export function partSounds(parts: Part[], leads: readonly string[]): Record<string, PartSound> {
  const chosen = new Set(leads);
  const out: Record<string, PartSound> = {};
  const anyLead = parts.some((p) => p.kind !== 'instrument' && chosen.has(p.id));
  let others = 0;
  for (const part of parts) {
    if (!anyLead || part.kind === 'instrument') out[part.id] = { timbre: 'normal', pan: 0 };
    else if (chosen.has(part.id)) out[part.id] = { timbre: 'lead', pan: 0 };
    else out[part.id] = { timbre: 'background', pan: others++ % 2 === 0 ? -BACKGROUND_PAN : BACKGROUND_PAN };
  }
  return out;
}
