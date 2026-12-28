import { eventStartMs, type PlaybackTimeline } from '../timeline/timeline';
import { targetForEvent, type TunerTarget } from '../tuner/target';

interface TapState {
  playing: boolean;
  busy: boolean;
  tunerOn: boolean;
}

export interface ScoreTap {
  ms: number;
  reference?: Extract<TunerTarget, { kind: 'note' }>;
  activateTuner: boolean;
}

/** A normal score tap seeks. While stopped, an unambiguous pitched event
 * also auditions, independently of microphone/afinador visibility. */
export function planScoreTap(timeline: PlaybackTimeline, id: string, state: TapState): ScoreTap | undefined {
  const ms = eventStartMs(timeline, id);
  if (ms === undefined) return undefined;
  if (state.playing || state.busy) return { ms, activateTuner: false };
  const target = targetForEvent(timeline, id);
  if (target.kind !== 'note') return { ms, activateTuner: false };
  return { ms, reference: target, activateTuner: state.tunerOn };
}
