// Playback of the timeline on an audio transport. The transport runs in
// "score time": its tempo is fixed at 60 quarter notes per minute, so one
// beat is one second of the timeline at 100 % tempo, and changing the
// rehearsal tempo only changes the transport's bpm. Notes are scheduled
// once, in ticks, on the audio clock; nothing here uses UI timers.
import type { Part } from '../model/score';
import type { PlaybackTimeline } from '../timeline/timeline';
import { DEFAULT_MIX, effectiveGains, gainToDb, type PartMix } from './mixer';

export const BASE_BPM = 60;
export const PPQ = 960;
export const MIN_TEMPO = 0.25;
export const MAX_TEMPO = 2;

/** The part of Tone.js's Transport the player uses (also implemented by test fakes). */
export interface TransportLike {
  PPQ: number;
  bpm: { value: number };
  ticks: number;
  loop: boolean;
  loopStart: number | string;
  loopEnd: number | string;
  readonly state: 'started' | 'stopped' | 'paused';
  schedule(callback: (time: number) => void, time: string): number;
  cancel(after?: number): unknown;
  start(time?: number): unknown;
  pause(time?: number): unknown;
  stop(time?: number): unknown;
  getTicksAtTime(time?: number): number;
}

export interface VoiceLike {
  /** Starts a note at audio time `time` lasting `durationSec` real seconds. */
  trigger(midi: number, durationSec: number, time: number): void;
  releaseAll(): void;
  setVolumeDb(db: number): void;
}

export interface AudioBackend {
  readonly transport: TransportLike;
  /** Unlocks audio; must be called from a user gesture on mobile browsers. */
  start(): Promise<void>;
  createVoice(part: Part): VoiceLike;
  /** Raw audio clock, in seconds. */
  currentTime(): number;
  /** Estimated delay between scheduling and hearing, in seconds. */
  outputLatency(): number;
  /** Runs fn on the main thread when audio time `time` is heard. */
  atAudioTime(fn: () => void, time: number): void;
}

export interface LoopRange {
  startMs: number;
  endMs: number;
}

export function msToTicks(ms: number): number {
  return Math.round((ms / 1000) * PPQ);
}

export function ticksToMs(ticks: number): number {
  return (ticks / PPQ) * 1000;
}

export class Player {
  private timeline: PlaybackTimeline | undefined;
  private voices = new Map<string, VoiceLike>();
  private mix: Record<string, PartMix> = {};
  private tempo = 1;
  private loopRange: LoopRange | null = null;
  private endListeners = new Set<() => void>();

  constructor(private readonly backend: AudioBackend) {
    const t = backend.transport;
    t.PPQ = PPQ;
    t.bpm.value = BASE_BPM;
  }

  /** Replaces the score being played. Stops playback and resets position. */
  load(timeline: PlaybackTimeline, parts: Part[]): void {
    const t = this.backend.transport;
    t.stop();
    t.cancel(0);
    for (const voice of this.voices.values()) voice.releaseAll();
    this.timeline = timeline;

    for (const part of parts) {
      if (!this.voices.has(part.id)) this.voices.set(part.id, this.backend.createVoice(part));
      this.mix[part.id] ??= { ...DEFAULT_MIX };
    }
    this.applyMix();

    for (const note of timeline.notes) {
      const voice = this.voices.get(note.partId);
      if (!voice) continue;
      const scoreSeconds = (note.endMs - note.startMs) / 1000;
      t.schedule((time) => voice.trigger(note.midi, scoreSeconds / this.tempo, time), `${msToTicks(note.startMs)}i`);
    }
    t.schedule((time) => {
      if (this.loopRange) return;
      this.backend.atAudioTime(() => this.finish(), time);
    }, `${msToTicks(timeline.durationMs)}i`);
    t.ticks = 0;
    this.applyLoop();
  }

  async play(): Promise<void> {
    if (!this.timeline) return;
    await this.backend.start();
    const t = this.backend.transport;
    if (t.state === 'started') return;
    if (!this.loopRange && this.positionMs >= this.timeline.durationMs) t.ticks = 0;
    t.start();
  }

  pause(): void {
    this.backend.transport.pause();
    this.releaseAll();
  }

  stop(): void {
    const t = this.backend.transport;
    t.stop();
    t.ticks = this.loopRange ? msToTicks(this.loopRange.startMs) : 0;
    this.releaseAll();
  }

  get playing(): boolean {
    return this.backend.transport.state === 'started';
  }

  get durationMs(): number {
    return this.timeline?.durationMs ?? 0;
  }

  /** Position in timeline milliseconds (100 % tempo), as currently heard. */
  get positionMs(): number {
    const t = this.backend.transport;
    if (t.state !== 'started') return ticksToMs(t.ticks);
    const heard = this.backend.currentTime() - this.backend.outputLatency();
    return Math.max(0, ticksToMs(t.getTicksAtTime(heard)));
  }

  seek(ms: number): void {
    const clamped = Math.min(Math.max(0, ms), this.durationMs);
    this.releaseAll();
    this.backend.transport.ticks = msToTicks(clamped);
  }

  /** Rehearsal tempo as a factor of the written tempo (1 = as written). */
  setTempo(factor: number): void {
    this.tempo = Math.min(MAX_TEMPO, Math.max(MIN_TEMPO, factor));
    this.backend.transport.bpm.value = BASE_BPM * this.tempo;
  }

  get tempoFactor(): number {
    return this.tempo;
  }

  setLoop(range: LoopRange | null): void {
    if (range && !(range.endMs > range.startMs)) range = null;
    this.loopRange = range;
    this.applyLoop();
    if (range) {
      const pos = this.positionMs;
      if (pos < range.startMs || pos >= range.endMs) this.seek(range.startMs);
    }
  }

  get loop(): LoopRange | null {
    return this.loopRange;
  }

  setMix(partId: string, change: Partial<PartMix>): void {
    this.mix[partId] = { ...(this.mix[partId] ?? DEFAULT_MIX), ...change };
    this.applyMix();
  }

  getMix(partId: string): PartMix {
    return { ...(this.mix[partId] ?? DEFAULT_MIX) };
  }

  onEnd(listener: () => void): () => void {
    this.endListeners.add(listener);
    return () => this.endListeners.delete(listener);
  }

  private finish(): void {
    const t = this.backend.transport;
    t.stop();
    t.ticks = 0;
    this.releaseAll();
    for (const listener of this.endListeners) listener();
  }

  private applyLoop(): void {
    const t = this.backend.transport;
    if (this.loopRange) {
      t.loopStart = `${msToTicks(this.loopRange.startMs)}i`;
      t.loopEnd = `${msToTicks(this.loopRange.endMs)}i`;
      t.loop = true;
    } else {
      t.loop = false;
    }
  }

  private applyMix(): void {
    const gains = effectiveGains(this.mix);
    for (const [id, voice] of this.voices) voice.setVolumeDb(gainToDb(gains[id] ?? 0));
  }

  private releaseAll(): void {
    for (const voice of this.voices.values()) voice.releaseAll();
  }
}
