// The game uses the heard timeline, not elapsed wall time or animation frames.
export const PITCH_GAME_PATH = 'scores/exercise-pitch-game.musicxml';
// Reference sounds throughout the note, at a reduced volume.
export const GAME_REFERENCE_GAIN = 0.4;
// Listen-only echo calibration, then allow the analysis window to clear.
export const GAME_ECHO_LEARN_MS = 650;
export const GAME_LISTEN_MS = 950;
// Beginner-friendly challenge; ordinary tuner tolerance remains unchanged.
export const GAME_GOAL_MS = 200;
export const GAME_IN_TUNE_CENTS = 30;
const MAX_SAMPLE_GAP_MS = 125;
export type CupState = 'pending' | 'won' | 'missed';
export interface GameNote { eventId: string; startMs: number; endMs: number }

export class PitchGame {
  readonly cups = new Map<string, CupState>();
  private credit = new Map<string, number>();
  private previous?: { id: string; ms: number };
  private notesById: Map<string, GameNote>;
  started = false;
  finished = false;

  constructor(readonly notes: readonly GameNote[]) {
    this.notesById = new Map(notes.map(n => [n.eventId, n]));
    this.reset();
  }

  get score(): number { return [...this.cups.values()].filter(c => c === 'won').length; }
  get total(): number { return this.notes.length; }

  /** Current glass and display anchor use the same half-open heard interval. */
  noteAt(ms: number): GameNote | undefined {
    return this.notes.find(note => ms >= note.startMs && ms < note.endMs);
  }
  progress(id: string): number {
    if (this.cups.get(id) === 'won') return 1;
    return Math.min(0.999, (this.credit.get(id) ?? 0) / GAME_GOAL_MS);
  }

  reset(): void {
    this.started = this.finished = false;
    this.credit.clear();
    this.cups.clear();
    this.previous = undefined;
    for (const n of this.notes) this.cups.set(n.eventId, 'pending');
  }

  begin(): void { this.reset(); this.started = true; }
  interrupt(): boolean {
    const id = this.previous?.id;
    this.previous = undefined;
    if (!id || this.cups.get(id) === 'won') return false;
    const hadCredit = (this.credit.get(id) ?? 0) > 0;
    this.credit.delete(id);
    return hadCredit;
  }

  /** Only intervals between two fresh, valid in-tune samples count. */
  sample(ms: number, id: string | undefined, inTune: boolean): boolean {
    if (!this.started || this.finished || !Number.isFinite(ms)) return false;
    let changed = false;
    for (const note of this.notes) {
      if (ms >= note.endMs && this.cups.get(note.eventId) === 'pending') {
        this.cups.set(note.eventId, 'missed');
        changed = true;
      }
    }
    const note = id ? this.notesById.get(id) : undefined;
    if (!note || !inTune || ms < note.startMs + GAME_LISTEN_MS || ms >= note.endMs || this.cups.get(note.eventId) !== 'pending') {
      return this.interrupt() || changed;
    }
    const prev = this.previous;
    if (prev?.id !== note.eventId) {
      const reset = this.interrupt();
      this.previous = { id: note.eventId, ms };
      return reset || changed;
    }
    const dt = ms - prev.ms;
    if (dt === 0) return changed;
    if (dt < 0 || dt > MAX_SAMPLE_GAP_MS) {
      const reset = this.interrupt();
      this.previous = { id: note.eventId, ms };
      return reset || changed;
    }
    this.previous = { id: note.eventId, ms };
    const credit = (this.credit.get(note.eventId) ?? 0) + dt;
    this.credit.set(note.eventId, credit);
    if (credit >= GAME_GOAL_MS) {
      this.cups.set(note.eventId, 'won');
      return true;
    }
    return true; // update this cup's fill without re-rendering the score
  }

  finish(): void {
    if (!this.started) return;
    this.finished = true;
    this.interrupt();
    for (const [id, state] of this.cups) if (state === 'pending') this.cups.set(id, 'missed');
  }
}

export function gameFeedback(score: number, total: number): 'game.perfect' | 'game.great' | 'game.good' | 'game.practice' {
  if (score === total && total > 0) return 'game.perfect';
  const ratio = total ? score / total : 0;
  return ratio >= 0.8 ? 'game.great' : ratio >= 0.5 ? 'game.good' : 'game.practice';
}
