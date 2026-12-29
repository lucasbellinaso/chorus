import { IN_TUNE_CENTS } from './pitch';

export const HISTORY_MS = 10000;
export interface PitchPoint { at: number; hz: number | null }
export const frequencyAt = (target: number, cents: number): number => target * 2 ** (cents / 1200);
export const deviation = (hz: number, target: number): number => 1200 * Math.log2(hz / target);

export function appendPitch(points: PitchPoint[], at: number, hz: number | null): void {
  points.push({ at, hz: hz !== null && Number.isFinite(hz) && hz > 0 ? hz : null });
  while (points.length && points[0]!.at < at - HISTORY_MS) points.shift();
}

/** A logarithmic frequency axis keeps equal pitch intervals equal in height.
 * Expand for adjacent octaves instead of folding them onto the target. */
export function pitchExtent(points: readonly PitchPoint[], target: number): number {
  const peak = points.reduce((max, point) => point.hz === null ? max
    : Math.max(max, Math.abs(deviation(point.hz, target))), 0);
  return Math.max(100, 100 * 2 ** Math.ceil(Math.log2(Math.max(100, peak) / 100)));
}

export function pitchPlot(points: readonly PitchPoint[], target: number, now: number, width: number, height: number) {
  const extent = pitchExtent(points, target);
  const y = (cents: number) => height * (1 - cents / extent) / 2;
  let path = '';
  let prev: number | undefined;
  for (const point of points) {
    if (point.hz === null || point.at < now - HISTORY_MS || point.at > now) { prev = undefined; continue; }
    const x = width * (1 + (point.at - now) / HISTORY_MS);
    const ordinate = y(deviation(point.hz, target));
    // Do not connect across silence, or across a throttled sampling timer.
    path += `${prev === undefined || point.at - prev > 250 ? 'M' : 'L'}${x.toFixed(2)},${ordinate.toFixed(2)} `;
    prev = point.at;
  }
  return { extent, path: path.trim(), y, bandTop: y(IN_TUNE_CENTS), bandBottom: y(-IN_TUNE_CENTS) };
}
