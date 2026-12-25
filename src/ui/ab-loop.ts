// A-B passage repeat from one button: first tap marks the bar being played
// as the start (A), second tap marks the current bar as the end (B) and
// starts repeating, third tap switches it off. Pure, so it is tested alone.

export type AbStage = 'off' | 'a' | 'on';

export interface AbState {
  stage: AbStage;
  /** Measure indices (notated order). */
  from: number;
  to: number;
}

export function nextAb(state: AbState, currentMeasure: number): AbState {
  if (state.stage === 'off') return { stage: 'a', from: currentMeasure, to: currentMeasure };
  if (state.stage === 'a') {
    // An end before the start just swaps them.
    return { stage: 'on', from: Math.min(state.from, currentMeasure), to: Math.max(state.from, currentMeasure) };
  }
  return { ...state, stage: 'off' };
}
