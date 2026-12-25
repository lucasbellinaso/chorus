// Per-part mix: volume, mute and solo. Pure functions, so the rules are
// tested without audio. If any part is soloed, only soloed parts sound;
// mute always wins over solo.

export interface PartMix {
  /** Linear volume, 0 to 1. */
  gain: number;
  mute: boolean;
  solo: boolean;
}

export const DEFAULT_MIX: PartMix = { gain: 0.8, mute: false, solo: false };

export function effectiveGains(mix: Record<string, PartMix>): Record<string, number> {
  const anySolo = Object.values(mix).some((m) => m.solo && !m.mute);
  const out: Record<string, number> = {};
  for (const [id, m] of Object.entries(mix)) {
    const audible = !m.mute && (!anySolo || m.solo);
    out[id] = audible ? clamp01(m.gain) : 0;
  }
  return out;
}

export function clamp01(x: number): number {
  return Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0;
}

/** Linear gain to decibels; silence is -Infinity. */
export function gainToDb(gain: number): number {
  return gain <= 0 ? -Infinity : 20 * Math.log10(gain);
}
