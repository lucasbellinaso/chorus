import { GAME_CUE_SEC } from '../tuner/pitch-game';
// Playback of the timeline on an audio transport. The transport runs in
// "score time": its tempo is fixed at 60 quarter notes per minute, so one
// beat is one second of the timeline at 100 % tempo, and changing the
// rehearsal tempo only changes the transport's bpm. Notes are scheduled
// once, in ticks, on the audio clock; nothing here uses UI timers.
import type { Part } from '../model/score';
import type { PlaybackTimeline } from '../timeline/timeline';
import { partSounds, type Timbre } from './timbre';
import { PLAY_SAMPLE_BUDGET_MS, waitAtMost } from './prepare';
import { DEFAULT_MIX, clamp01, effectiveGains, gainToDb, type PartMix } from './mixer';

export const BASE_BPM = 60;
export const PPQ = 960;
export const MIN_TEMPO = 0.25;
export const MAX_TEMPO = 2;
/** A note counts as held across a start or jump when this much of it lies on each side. */
const HELD_MIN_MS = 100;
/** Most notes a scrub step plays at once (the latest ones passed). */
const SCRUB_MAX_NOTES = 8;
/** Longest a scrubbed note lasts (s): short, so fast moves stay clear. */
const SCRUB_NOTE_MAX_SEC = 0.4;
const REFERENCE_SEC = 0.6;
const REFERENCE_SETUP_SEC = 0.09;

/**
 * Loudness of scrubbed notes for a speed against the normal one: full up to
 * twice as fast, then softer as it speeds up, silent beyond 16 times.
 */
export function scrubGain(speed: number): number {
  if (!(speed > 0) || speed > 16) return 0;
  return Math.min(1, 2 / speed);
}

/** How long after play the start position is held while the clock catches up (s). */
const START_HOLD_SEC = 0.5;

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
  /** Removes one event added with schedule. */
  clear(eventId: number): unknown;
  cancel(after?: number): unknown;
  start(time?: number): unknown;
  pause(time?: number): unknown;
  stop(time?: number): unknown;
  getTicksAtTime(time?: number): number;
}

export interface VoiceLike {
  /**
   * Starts a note at audio time `time` lasting `durationSec` real seconds;
   * `accent` is its own push from the score (accent, sf), 1 for none.
   */
  trigger(midi: number, durationSec: number, time: number, accent?: number): void;
  /**
   * Moves the part's level from the score's marks (1 = mezzo-forte) at audio
   * time `time`: at once when sudden, else eased by a second-order low-pass
   * whose stages have time constant `easeSec` (see dynamicsTimeConstant).
   */
  setDynamics?(level: number, time: number, sudden: boolean, easeSec?: number): void;
  /** Construct and validate the selected instrument before the audio clock starts. */
  prime?(): void;
  releaseAll(): void;
  setVolumeDb(db: number): void;
  /** Changes the sound (see audio/timbre.ts); optional for simple backends. */
  setTimbre?(timbre: Timbre): void;
  /** Stereo position, -1 (left) to 1 (right). */
  setPan?(pan: number): void;
  /** Release length of the currently selected sound, for isolated previews. */
  releaseTailSec?(): number;
  /** Destroy an independent reference voice and stop its sound immediately. */
  dispose?(): void;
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
  /** Reference voices use the same sound engine, but bypass the transport fade. */
  createVoice(part: Part, reference?: boolean): VoiceLike;
  createClick(): ClickLike;
  /**
   * Downloads what the voices of these parts need to sound for notes in
   * low..high (MIDI), such as recorded samples. Optional; voices still
   * sound (with a simpler sound) before it finishes or if it fails.
   */
  prepare?(parts: Part[], range: { low: number; high: number }): Promise<void>;
  /** Raw audio clock, in seconds. */
  currentTime(): number;
  /** Audio-clock instant for the first scheduled attack, including scheduler lookahead. */
  startTime?(): number;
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
  /**
   * Optional: fades everything out within a few hundredths of a second from
   * audio time `time`, so a pause is heard at once, without the release
   * tails of the notes or the notes already queued ahead.
   */
  mute?(time: number): void;
  /** Optional: brings the sound back from audio time `time`. */
  unmute?(time: number): void;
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
  /** Linear volume, 0 to 1. */
  gain: number;
}

export const DEFAULT_METRONOME: MetronomeSettings = { on: false, gain: 0.7 };


export interface AuditionNote { partId: string; midi: number; eventId: string; startMs: number }

export interface LoopRange {
  startMs: number;
  endMs: number;
}

/**
 * Transport ticks for a timeline time, rounded up: a jump to a measure's
 * start must not land a fraction of a millisecond before it, or the
 * position would still read as the measure before (and "next measure"
 * would stay where it is). Notes are scheduled with the same rounding.
 */
export function msToTicks(ms: number): number {
  return Math.max(0, Math.ceil((ms / 1000) * PPQ - 1e-6));
}

export function ticksToMs(ticks: number): number {
  return (ticks / PPQ) * 1000;
}

export class Player {
  private timeline: PlaybackTimeline | undefined;
  private preparation: { timeline: PlaybackTimeline; work: Promise<void> } | undefined;
  private playVersion = 0;
  private cancelStart: (() => void) | undefined;
  private voices = new Map<string, VoiceLike>();
  private mix: Record<string, PartMix> = {};
  private tempo = 1;
  private loopRange: LoopRange | null = null;
  private endListeners = new Set<() => void>();
  /** Position playback started from, held until the sound from it is heard. */
  private startFloor: { ms: number; until: number; at: number; movingAt: number } | null = null;
  /** Last position reported while playing, to hide tiny backward wobbles. */
  private lastHeardMs = -1;
  private monitorMuted = false;
  private pitchGame = false;
  private auditionVoice: VoiceLike | undefined;
  private auditionDone: ((outputDelayMs: number) => void) | undefined;
  private auditionVersion = 0;
  private metronome: MetronomeSettings = { ...DEFAULT_METRONOME };
  private click: ClickLike | undefined;
  private parts: Part[] = [];
  /** Voices chosen for rehearsal: played with the lead sound. */
  private leads: string[] = [];
  /** One-off event that brings back the notes held at a start or jump. */
  private resumeEvent: number | undefined;
  /** Event at the loop's start that brings back the notes held there. */
  private loopEvent: number | undefined;

  constructor(private readonly backend: AudioBackend) {
    const t = backend.transport;
    t.PPQ = PPQ;
    t.bpm.value = BASE_BPM;
  }

  /** Coalesce background preparation and the Play readiness gate per score. */
  prepare(timeline: PlaybackTimeline, parts: Part[]): Promise<void> {
    if (this.preparation?.timeline === timeline) return this.preparation.work;
    if (!this.backend.prepare || timeline.notes.length === 0) return Promise.resolve();
    let low = 127;
    let high = 0;
    for (const note of timeline.notes) {
      low = Math.min(low, note.midi);
      high = Math.max(high, note.midi);
    }
    const work = this.backend.prepare(parts, { low, high });
    const entry = { timeline, work };
    this.preparation = entry;
    void work.catch(() => { if (this.preparation === entry) this.preparation = undefined; });
    return work;
  }

  private invalidateStart(): void {
    ++this.playVersion;
    this.cancelStart?.();
    this.cancelStart = undefined;
  }

  /** Wait for the score's samples or the fallback deadline; no score time
   * elapses here. Cancellation never allows a late download to start music. */
  private async readyForPlay(timeline: PlaybackTimeline, beforeStart?: () => Promise<void>): Promise<boolean> {
    this.invalidateStart();
    const version = this.playVersion;
    const canceled = new Promise<void>(resolve => { this.cancelStart = resolve; });
    try {
      const samples = this.prepare(timeline, this.parts).catch(error => {
        console.warn('recorded sounds unavailable, using synthesized ones', error);
      });
      const prepared = waitAtMost(Promise.race([samples, canceled]), PLAY_SAMPLE_BUDGET_MS);
      if (beforeStart) {
        // The trainer unlocks Web Audio in the gesture. Do not attempt a
        // backend resume while getUserMedia is switching hardware routes:
        // its timeout could expire while the permission prompt is open.
        await Promise.race([prepared, canceled]);
        if (version !== this.playVersion || this.timeline !== timeline) return false;
        await Promise.race([beforeStart(), canceled]);
        if (version !== this.playVersion || this.timeline !== timeline) return false;
        await Promise.race([this.backend.start(), canceled]);
      } else {
        await Promise.race([Promise.all([this.backend.start(), prepared]), canceled]);
      }
      return version === this.playVersion && this.timeline === timeline;
    } finally {
      if (version === this.playVersion) {
        this.cancelStart?.();
        this.cancelStart = undefined;
      }
    }
  }

  /** Replaces the score being played. Stops playback and resets position. */
  load(timeline: PlaybackTimeline, parts: Part[]): void {
    this.invalidateStart();
    this.stopAudition();
    const t = this.backend.transport;
    t.stop();
    t.cancel(0);
    this.resumeEvent = undefined;
    this.loopEvent = undefined;
    for (const [id, voice] of this.voices) {
      voice.releaseAll();
      const oldPart = this.parts.find(part => part.id === id);
      const newPart = parts.find(part => part.id === id);
      // MusicXML part IDs can be reused by unrelated scores. A voice closes
      // over its part metadata, so do not reuse a choir sampler for an organ.
      if (!oldPart || !newPart || oldPart.kind !== newPart.kind || oldPart.family !== newPart.family
          || oldPart.voiceRole !== newPart.voiceRole) {
        voice.dispose?.();
        this.voices.delete(id);
      }
    }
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
      const beatMs = beatLengthAt(timeline.beats, note.startMs);
      t.schedule((time) => {
        voice.setDynamics?.(note.level, time, note.sudden, dynamicsTimeConstant(beatMs, this.tempo));
        voice.trigger(note.midi, this.pitchGame ? Math.min(GAME_CUE_SEC, scoreSeconds / this.tempo) : scoreSeconds / this.tempo, time, note.accent);
      }, `${msToTicks(note.startMs)}i`);
    }
    // Metronome clicks ride on the transport like notes, so they follow the
    // tempo, loops and seeking by themselves.
    this.click ??= this.backend.createClick();
    this.applyMetronomeVolume();
    for (const beat of timeline.beats) {
      t.schedule((time) => {
        if (this.metronome.on && !this.pitchGame) this.click?.trigger(beat.accent, time);
      }, `${msToTicks(beat.startMs)}i`);
    }
    t.schedule((time) => {
      if (this.loopRange) return;
      this.backend.atAudioTime(() => this.finish(), time);
    }, `${msToTicks(timeline.durationMs)}i`);
    t.ticks = 0;
    this.applyLoop();
  }

  /**
   * Starts playing from the current position. `movingAt` (ms of score per
   * second) is for music already moving on screen, as when a dragged score
   * is let go: playback starts ahead by the time until it is heard, and the
   * position keeps moving at that speed meanwhile instead of standing still.
   */
  async play(movingAt = 0, beforeStart?: () => Promise<void>): Promise<void> {
    const timeline = this.timeline;
    if (!timeline || this.playing) return;
    this.stopAudition();
    if (!await this.readyForPlay(timeline, beforeStart)) return;
    const t = this.backend.transport;
    if (t.state === 'started') return;
    // Sampler construction is outside the transport callback. The first
    // attack, just like later attacks, only schedules a ready instrument.
    for (const voice of this.voices.values()) voice.prime?.();
    if (!this.loopRange && this.positionMs >= timeline.durationMs) t.ticks = 0;
    if (movingAt > 0) this.seek(this.positionMs + this.lagSec * movingAt);
    this.primeDynamics(this.positionMs);
    const now = this.backend.currentTime();
    this.backend.unmute?.(now);
    const position = this.positionMs;
    this.resumeHeldAt(position);
    const startAt = this.backend.startTime?.() ?? now;
    this.startFloor = { ms: position, until: startAt + START_HOLD_SEC, at: startAt, movingAt };
    // Explicitly anchor the visual start to the same audio time as the
    // transport. Simple/test backends retain their default start behavior.
    if (this.backend.startTime) t.start(startAt);
    else t.start();
  }

  /**
   * Sets each part straight to the level of its next note, so starting or
   * jumping in the middle does not ease in from an old level.
   */
  private primeDynamics(ms: number): void {
    if (!this.timeline) return;
    const now = this.backend.currentTime();
    const done = new Set<string>();
    for (const note of this.timeline.notes) {
      if (note.startMs < ms - 1 || done.has(note.partId)) continue;
      done.add(note.partId);
      this.voices.get(note.partId)?.setDynamics?.(note.level, now, true);
    }
  }

  /**
   * Stops the sound at once: the transport stops at the audio clock's
   * present (not a moment ahead, where Tone would put it) and the output
   * fades out in a few hundredths of a second, so neither the notes already
   * queued nor the samples' release tails are heard.
   */
  pause(): void {
    this.silence((now) => this.backend.transport.pause(now));
  }

  stop(): void {
    this.silence((now) => this.backend.transport.stop(now));
    this.backend.transport.ticks = this.loopRange ? msToTicks(this.loopRange.startMs) : 0;
  }

  private silence(halt: (now: number) => void): void {
    this.invalidateStart();
    this.stopAudition();
    this.startFloor = null;
    const now = this.backend.currentTime();
    halt(now);
    this.backend.mute?.(now);
    this.releaseAll();
    // Notes queued just ahead of the pause start after it: let them go too.
    this.backend.atAudioTime(() => {
      if (!this.playing) this.releaseAll();
    }, now + 0.2);
  }

  /** Seconds between scheduling a sound and hearing it. */
  get lagSec(): number {
    const now = this.backend.currentTime();
    return Math.max(0, now - (this.backend.heardTime?.() ?? now - this.backend.outputLatency()));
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
    if (t.state !== 'started') {
      this.lastHeardMs = -1;
      return ticksToMs(t.ticks);
    }
    // Right after the audio starts, the heard time is before the context's
    // zero (current time minus output latency); Tone.js has no transport
    // state there and throws (seen in WebKit on the first Play).
    const heard = Math.max(0, this.backend.heardTime?.() ?? this.backend.currentTime() - this.backend.outputLatency());
    let ms = Math.max(0, ticksToMs(t.getTicksAtTime(heard)));
    // Just after play, the time being heard is still before the start, where
    // the clock reads the old position (often 0): hold the start position
    // instead of flashing back.
    const floor = this.startFloor;
    if (floor && heard < floor.until) {
      // Moving music (a dragged score let go) keeps moving until its start is heard.
      if (heard < floor.at) ms = floor.ms - (floor.at - heard) * floor.movingAt;
      else ms = Math.max(ms, floor.ms);
    }
    // Clock estimates can step back by a few ms; a real jump back (loop,
    // seek) is far larger.
    if (ms < this.lastHeardMs && this.lastHeardMs - ms < 80) return this.lastHeardMs;
    this.lastHeardMs = ms;
    return ms;
  }

  seek(ms: number): void {
    this.stopAudition();
    const clamped = Math.min(Math.max(0, ms), this.durationMs);
    this.releaseAll();
    this.lastHeardMs = -1;
    this.startFloor = null;
    this.backend.transport.ticks = msToTicks(clamped);
    this.resumeHeldAt(clamped);
  }

  /**
   * Notes are scheduled where they start, so a start or a jump into the middle
   * of a held note (a sustained chord, a long tied note) would leave it silent
   * until the next one. This brings such notes back, for what is left of them,
   * when the transport reaches `ms`. The loop's own start has its event.
   */
  private resumeHeldAt(ms: number): void {
    const t = this.backend.transport;
    if (this.resumeEvent !== undefined) t.clear(this.resumeEvent);
    this.resumeEvent = undefined;
    if (this.loopRange && Math.abs(ms - this.loopRange.startMs) < 1) return;
    if (this.heldAt(ms).length === 0) return;
    const id = t.schedule((time) => {
      t.clear(id);
      if (this.resumeEvent === id) this.resumeEvent = undefined;
      this.triggerHeld(ms, time);
    }, `${msToTicks(ms)}i`);
    this.resumeEvent = id;
  }

  /** Notes that started before `ms` and still sound for a while after it. */
  private heldAt(ms: number): PlaybackTimeline['notes'] {
    return (this.timeline?.notes ?? []).filter((n) => n.startMs < ms - HELD_MIN_MS && n.endMs - ms > HELD_MIN_MS);
  }

  private triggerHeld(ms: number, time: number): void {
    if (this.pitchGame) return; // no reference sound mid-measure on resume
    for (const note of this.heldAt(ms)) {
      this.voices.get(note.partId)?.trigger(note.midi, (note.endMs - ms) / 1000 / this.tempo, time);
    }
  }

  /**
   * While the score is dragged with the music held, like a DJ moving a
   * record: plays at once, short, the notes whose start the playhead passed
   * going forward from fromMs to toMs (nothing going back). `speed` is how
   * fast the score moves against its normal speed (1 = as it plays); faster
   * is softer, and very fast is silent.
   */
  scrub(fromMs: number, toMs: number, speed: number): void {
    if (!this.timeline || toMs <= fromMs || this.playing) return;
    const gain = scrubGain(speed);
    if (gain <= 0) return;
    const crossed = this.timeline.notes.filter((n) => n.startMs > fromMs && n.startMs <= toMs);
    if (crossed.length === 0) return;
    const now = this.backend.currentTime();
    this.backend.unmute?.(now);
    for (const note of crossed.slice(-SCRUB_MAX_NOTES)) {
      const seconds = (note.endMs - note.startMs) / 1000 / this.tempo / Math.max(speed, 0.5);
      this.voices.get(note.partId)?.trigger(note.midi, Math.min(SCRUB_NOTE_MAX_SEC, seconds), now, note.accent * gain);
    }
  }

  /** Play a single score note with the same recorded sample/synthesized
   * fallback, timbre, pan and note dynamics as normal playback. An isolated
   * voice bypasses the transport's pause fade; no other part or metronome
   * starts. A deliberately tapped muted voice remains audible at its saved
   * gain (or default if zero), without changing the mixer. */
  async audition(note: AuditionNote, finished: (outputDelayMs: number) => void): Promise<void> {
    this.stopAudition();
    const version = this.auditionVersion;
    this.auditionDone = finished;
    const part = this.parts.find(p => p.id === note.partId);
    const timelineNote = this.timeline?.notes.find(n => n.partId === note.partId && n.midi === note.midi
      && n.eventIds.includes(note.eventId) && n.startMs <= note.startMs && note.startMs < n.endMs);
    if (!part || !timelineNote || this.playing) { this.stopAudition(); return; }
    try {
      await this.backend.start();
      if (version !== this.auditionVersion || !this.timeline) return;
      await waitAtMost(this.prepare(this.timeline, this.parts).catch(() => undefined), PLAY_SAMPLE_BUDGET_MS);
      if (version !== this.auditionVersion) return;
      if (this.playing) { this.stopAudition(); return; }
      const voice = this.auditionVoice = this.backend.createVoice(part, true);
      const sound = partSounds(this.parts, this.leads)[part.id]!;
      voice.setTimbre?.(sound.timbre);
      voice.prime?.();
      voice.setPan?.(sound.pan);
      const mix = this.mix[part.id] ?? DEFAULT_MIX;
      const effective = this.monitorMuted ? 0 : effectiveGains(this.mix)[part.id] ?? 0;
      voice.setVolumeDb(gainToDb(effective || clamp01(mix.gain) || DEFAULT_MIX.gain));
      // Allow the same channel/filter ramps used by playback to settle
      // before attacking the note.
      const time = this.backend.currentTime() + REFERENCE_SETUP_SEC;
      voice.setDynamics?.(timelineNote.level, time, true);
      voice.trigger(note.midi, REFERENCE_SEC, time, timelineNote.accent);
      const tail = voice.releaseTailSec?.() ?? 0.8;
      this.backend.atAudioTime(() => {
        if (version === this.auditionVersion) this.stopAudition();
      }, time + REFERENCE_SEC + tail);
    } catch (error) {
      if (version === this.auditionVersion) this.stopAudition();
      throw error;
    }
  }

  stopAudition(): number {
    ++this.auditionVersion;
    const voice = this.auditionVoice;
    this.auditionVoice = undefined;
    if (voice?.dispose) voice.dispose();
    else voice?.releaseAll();
    const done = this.auditionDone;
    this.auditionDone = undefined;
    const latency = Math.max(0, this.backend.outputLatency() * 1000);
    done?.(latency);
    return latency;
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

  setPitchGame(on: boolean): void { this.pitchGame = on; }

  setMetronome(change: Partial<MetronomeSettings>): void {
    this.metronome = { ...this.metronome, ...change };
    this.applyMetronomeVolume();
  }

  /** Temporarily silence reference audio for speaker-mode tuning. The
   * transport, mixer choices and metronome settings stay intact. */
  setMonitorMuted(muted: boolean): void {
    if (this.monitorMuted === muted) return;
    this.monitorMuted = muted;
    this.applyMix();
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

  private applyMetronomeVolume(): void {
    this.click?.setVolumeDb(gainToDb(this.monitorMuted ? 0 : this.metronome.gain));
  }

  private applyLoop(): void {
    const t = this.backend.transport;
    if (this.loopEvent !== undefined) t.clear(this.loopEvent);
    this.loopEvent = undefined;
    if (this.loopRange) {
      const startMs = this.loopRange.startMs;
      t.loopStart = `${msToTicks(startMs)}i`;
      t.loopEnd = `${msToTicks(this.loopRange.endMs)}i`;
      t.loop = true;
      if (this.heldAt(startMs).length > 0) this.loopEvent = t.schedule((time) => this.triggerHeld(startMs, time), `${msToTicks(startMs)}i`);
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
    for (const [id, voice] of this.voices) voice.setVolumeDb(gainToDb(this.monitorMuted ? 0 : (gains[id] ?? 0)));
  }

  private releaseAll(): void {
    for (const voice of this.voices.values()) voice.releaseAll();
  }
}

/**
 * Time constant of each of the two easing stages of the loudness level, in
 * seconds: 0.3 of a beat at the tempo heard (the score's tempo at that point
 * and the rehearsal speed), kept between 0.06 and 0.4 s. That is 0.25 s at
 * 72 bpm and 0.15 s at 120 bpm; at half speed it doubles.
 */
export function dynamicsTimeConstant(beatMs: number, tempoFactor: number): number {
  const seconds = (0.3 * beatMs) / 1000 / Math.max(0.01, tempoFactor);
  return Math.min(0.4, Math.max(0.06, seconds));
}

/** Length of the beat that holds a moment, in timeline milliseconds (500 ms when unknown). */
export function beatLengthAt(beats: ReadonlyArray<{ startMs: number }>, ms: number): number {
  let lo = 0;
  let hi = beats.length - 1;
  if (hi < 1) return 500;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (beats[mid]!.startMs <= ms) lo = mid;
    else hi = mid - 1;
  }
  const next = beats[lo + 1] ?? beats[lo];
  const prev = lo + 1 < beats.length ? beats[lo]! : beats[lo - 1]!;
  const length = next!.startMs - prev.startMs;
  return length > 0 ? length : 500;
}
