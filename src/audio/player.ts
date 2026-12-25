// Playback of the timeline on an audio transport. The transport runs in
// "score time": its tempo is fixed at 60 quarter notes per minute, so one
// beat is one second of the timeline at 100 % tempo, and changing the
// rehearsal tempo only changes the transport's bpm. Notes are scheduled
// once, in ticks, on the audio clock; nothing here uses UI timers.
import type { Part } from '../model/score';
import { countIn, type PlaybackTimeline } from '../timeline/timeline';
import { partSounds, type Timbre } from './timbre';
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
  /** Changes the sound (see audio/timbre.ts); optional for simple backends. */
  setTimbre?(timbre: Timbre): void;
  /** Stereo position, -1 (left) to 1 (right). */
  setPan?(pan: number): void;
}

/** Metronome click sound. */
export interface ClickLike {
  /** A click at audio time `time`; accented on the first beat of a measure. */
  trigger(accent: boolean, time: number): void;
  setVolumeDb(db: number): void;
  /** Stops it for good, including clicks already scheduled. */
  dispose(): void;
}

export interface AudioBackend {
  readonly transport: TransportLike;
  /** Unlocks audio; must be called from a user gesture on mobile browsers. */
  start(): Promise<void>;
  createVoice(part: Part): VoiceLike;
  createClick(): ClickLike;
  /** Raw audio clock, in seconds. */
  currentTime(): number;
  /** Estimated delay between scheduling and hearing, in seconds. */
  outputLatency(): number;
  /**
   * Optional: audio-clock time being heard right now, smooth between audio
   * callbacks (phones advance currentTime in coarse steps). Falls back to
   * currentTime() - outputLatency().
   */
  heardTime?(): number;
  /** Runs fn on the main thread when audio time `time` is heard. */
  atAudioTime(fn: () => void, time: number): void;
}

/** The browser did not let audio start (e.g. some in-app browsers). */
export class AudioBlockedError extends Error {
  constructor() {
    super('audio blocked');
    this.name = 'AudioBlockedError';
  }
}

/**
 * Creates and resumes an AudioContext synchronously. Call it directly in a
 * tap handler, before any await, so the browser counts it as user-started.
 */
export function unlockAudio(): AudioContext | undefined {
  const Ctor = globalThis.AudioContext ?? (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return undefined;
  try {
    const context = new Ctor({ latencyHint: 'interactive' });
    void context.resume().catch(() => undefined);
    return context;
  } catch {
    return undefined;
  }
}

export interface MetronomeSettings {
  /** Clicks on every beat while playing. */
  on: boolean;
  /** One measure of clicks before playback starts. */
  countIn: boolean;
  /** Linear volume, 0 to 1. */
  gain: number;
}

export const DEFAULT_METRONOME: MetronomeSettings = { on: false, countIn: true, gain: 0.7 };

/** How far ahead of now the count-in starts, so its first click is not late. */
const COUNT_IN_LEAD_SEC = 0.1;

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
  /** Last position reported while playing, to hide tiny backward wobbles. */
  private lastHeardMs = -1;
  private metronome: MetronomeSettings = { ...DEFAULT_METRONOME };
  private click: ClickLike | undefined;
  private parts: Part[] = [];
  /** Voices chosen for rehearsal: played with the lead sound. */
  private leads: string[] = [];
  /** Count-in in progress: its own click sound and when playback begins. */
  private counting: { click: ClickLike; startsAt: number; ticks: number } | null = null;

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
    this.parts = parts;
    this.applyMix();
    this.applySounds();

    for (const note of timeline.notes) {
      const voice = this.voices.get(note.partId);
      if (!voice) continue;
      const scoreSeconds = (note.endMs - note.startMs) / 1000;
      t.schedule((time) => voice.trigger(note.midi, scoreSeconds / this.tempo, time), `${msToTicks(note.startMs)}i`);
    }
    // Metronome clicks ride on the transport like notes, so they follow the
    // tempo, loops and seeking by themselves.
    this.click ??= this.backend.createClick();
    this.applyMetronomeVolume();
    for (const beat of timeline.beats) {
      t.schedule((time) => {
        if (this.metronome.on) this.click?.trigger(beat.accent, time);
      }, `${msToTicks(beat.startMs)}i`);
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
    if (this.counting) return;
    if (!this.loopRange && this.positionMs >= this.timeline.durationMs) t.ticks = 0;
    if (!this.metronome.countIn) {
      t.start();
      return;
    }
    // Count-in: one measure of clicks on the audio clock, then the
    // transport starts exactly after the last beat.
    const plan = countIn(this.timeline, ticksToMs(t.ticks), this.tempo);
    const startsAt = this.backend.currentTime() + COUNT_IN_LEAD_SEC;
    const click = this.backend.createClick();
    click.setVolumeDb(gainToDb(this.metronome.gain));
    for (const c of plan.clicks) click.trigger(c.accent, startsAt + c.offsetSec);
    this.counting = { click, startsAt: startsAt + plan.durationSec, ticks: t.ticks };
    t.start(startsAt + plan.durationSec);
    const counting = this.counting;
    this.backend.atAudioTime(() => {
      if (this.counting !== counting) return;
      this.counting = null;
      // Let the last click ring out before freeing it.
      this.backend.atAudioTime(() => click.dispose(), this.backend.currentTime() + 0.3);
    }, startsAt + plan.durationSec);
  }

  /** True during the count-in, before the music starts. */
  get countingIn(): boolean {
    return this.counting !== null;
  }

  pause(): void {
    if (this.cancelCountIn()) return;
    this.backend.transport.pause();
    this.releaseAll();
  }

  stop(): void {
    const t = this.backend.transport;
    this.cancelCountIn();
    t.stop();
    t.ticks = this.loopRange ? msToTicks(this.loopRange.startMs) : 0;
    this.releaseAll();
  }

  get playing(): boolean {
    return this.counting !== null || this.backend.transport.state === 'started';
  }

  get durationMs(): number {
    return this.timeline?.durationMs ?? 0;
  }

  /** Position in timeline milliseconds (100 % tempo), as currently heard. */
  get positionMs(): number {
    const t = this.backend.transport;
    if (t.state !== 'started') {
      this.lastHeardMs = -1;
      return ticksToMs(t.ticks);
    }
    const heard = this.backend.heardTime?.() ?? this.backend.currentTime() - this.backend.outputLatency();
    const ms = Math.max(0, ticksToMs(t.getTicksAtTime(heard)));
    // Clock estimates can step back by a few ms; a real jump back (loop,
    // seek) is far larger.
    if (ms < this.lastHeardMs && this.lastHeardMs - ms < 80) return this.lastHeardMs;
    this.lastHeardMs = ms;
    return ms;
  }

  seek(ms: number): void {
    const clamped = Math.min(Math.max(0, ms), this.durationMs);
    if (this.counting) this.counting.ticks = msToTicks(clamped);
    this.releaseAll();
    this.lastHeardMs = -1;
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

  /** Voices being rehearsed (empty for all): they get the lead sound. */
  setLeadVoices(partIds: readonly string[]): void {
    this.leads = [...partIds];
    this.applySounds();
  }

  getMix(partId: string): PartMix {
    return { ...(this.mix[partId] ?? DEFAULT_MIX) };
  }

  setMetronome(change: Partial<MetronomeSettings>): void {
    this.metronome = { ...this.metronome, ...change };
    this.applyMetronomeVolume();
  }

  getMetronome(): MetronomeSettings {
    return { ...this.metronome };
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

  /** Stops a count-in that has not finished; true if there was one. */
  private cancelCountIn(): boolean {
    const counting = this.counting;
    if (!counting) return false;
    this.counting = null;
    counting.click.dispose();
    const t = this.backend.transport;
    t.stop(); // also cancels the transport start scheduled after the count-in
    t.ticks = counting.ticks;
    return true;
  }

  private applyMetronomeVolume(): void {
    this.click?.setVolumeDb(gainToDb(this.metronome.gain));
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

  private applySounds(): void {
    const sounds = partSounds(this.parts, this.leads);
    for (const [id, sound] of Object.entries(sounds)) {
      const voice = this.voices.get(id);
      voice?.setTimbre?.(sound.timbre);
      voice?.setPan?.(sound.pan);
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
