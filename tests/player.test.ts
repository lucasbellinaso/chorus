// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { PLAY_SAMPLE_BUDGET_MS } from '../src/audio/prepare';
import { effectiveGains, gainToDb } from '../src/audio/mixer';
import { PPQ, Player, beatLengthAt, dynamicsTimeConstant, msToTicks, ticksToMs, type AudioBackend, type ClickLike, type TransportLike, type VoiceLike } from '../src/audio/player';
import { parseMusicXml } from '../src/import';
import type { Part } from '../src/model/score';
import { buildTimeline } from '../src/timeline/timeline';

class FakeTransport implements TransportLike {
  PPQ = 192;
  bpm = { value: 120 };
  ticks = 0;
  loop = false;
  loopStart: number | string = 0;
  loopEnd: number | string = 0;
  state: 'started' | 'stopped' | 'paused' = 'stopped';
  events: Array<{ id: number; tick: number; callback: (time: number) => void }> = [];
  private nextId = 0;
  ticksAt = (time: number) => Math.round(time * 1000); // test hook
  schedule(callback: (time: number) => void, time: string) {
    expect(time).toMatch(/^\d+i$/);
    const id = ++this.nextId;
    this.events.push({ id, tick: Number.parseInt(time, 10), callback });
    return id;
  }
  cancel() {
    this.events = [];
  }
  clear(id: number) {
    const i = this.events.findIndex((e) => e.id === id);
    if (i >= 0) this.events.splice(i, 1);
  }
  startedAt: number | undefined;
  start(time?: number) {
    this.state = 'started';
    this.startedAt = time;
  }
  pausedAt: number | undefined;
  pause(time?: number) {
    this.pausedAt = time;
    this.state = 'paused';
  }
  stop() {
    this.state = 'stopped';
  }
  getTicksAtTime(time = 0) {
    return this.ticksAt(time);
  }
  /** Fires every event scheduled in [from, to) in tick order, passing a fake audio time. */
  fire(from: number, to: number) {
    for (const e of [...this.events].sort((a, b) => a.tick - b.tick)) {
      if (e.tick >= from && e.tick < to) e.callback(e.tick / 1000);
    }
  }
}

class FakeVoice implements VoiceLike {
  triggers: Array<[number, number, number]> = [];
  volumeDb = 0;
  releases = 0;
  disposed = false;
  primed = 0;
  prime() { this.primed++; }
  releaseTailSec() { return 0.35; }
  dispose() { this.disposed = true; }
  trigger(midi: number, durationSec: number, time: number) {
    this.triggers.push([midi, durationSec, time]);
  }
  releaseAll() {
    this.releases++;
  }
  setVolumeDb(db: number) {
    this.volumeDb = db;
  }
  timbre = '';
  pan = 0;
  setTimbre(timbre: string) {
    this.timbre = timbre;
  }
  setPan(pan: number) {
    this.pan = pan;
  }
}

class FakeClick implements ClickLike {
  clicks: Array<[boolean, number]> = [];
  volumeDb = 0;
  disposed = false;
  trigger(accent: boolean, time: number) {
    this.clicks.push([accent, time]);
  }
  setVolumeDb(db: number) {
    this.volumeDb = db;
  }
  dispose() {
    this.disposed = true;
  }
}

function setup(options: { deferAudio?: boolean; prepare?: AudioBackend['prepare']; startTime?: () => number } = {}) {
  const clicks: FakeClick[] = [];
  const pendingAudio: Array<() => void> = [];
  const fades: Array<[string, number]> = [];
  const transport = new FakeTransport();
  const voices = new Map<string, FakeVoice>();
  const references: Array<{ partId: string; voice: FakeVoice }> = [];
  let started = 0;
  let clock = 0;
  const backend: AudioBackend = {
    transport,
    prepare: options.prepare,
    startTime: options.startTime,
    start: async () => {
      started++;
    },
    createVoice: (part: Part, reference = false) => {
      const v = new FakeVoice();
      if (reference) references.push({ partId: part.id, voice: v });
      else voices.set(part.id, v);
      return v;
    },
    createClick: () => {
      const c = new FakeClick();
      clicks.push(c);
      return c;
    },
    currentTime: () => clock,
    outputLatency: () => 0.05,
    atAudioTime: (fn) => (options.deferAudio ? pendingAudio.push(fn) : fn()),
    mute: (time) => fades.push(['mute', time]),
    unmute: (time) => fades.push(['unmute', time]),
  };
  const score = parseMusicXml(readFileSync('tests/fixtures/satb-synthetic.musicxml', 'utf8'));
  const timeline = buildTimeline(score);
  const player = new Player(backend);
  player.load(timeline, score.parts);
  return { transport, voices, references, player, timeline, score, clicks, pendingAudio, fades, started: () => started, setClock: (t: number) => (clock = t) };
}

describe('mixer rules', () => {
  it('lets soloed parts through and mute win over solo', () => {
    const base = { gain: 0.5, mute: false, solo: false };
    expect(effectiveGains({ S: base, A: base })).toEqual({ S: 0.5, A: 0.5 });
    expect(effectiveGains({ S: { ...base, solo: true }, A: base })).toEqual({ S: 0.5, A: 0 });
    expect(effectiveGains({ S: { ...base, solo: true, mute: true }, A: base })).toEqual({ S: 0, A: 0.5 });
    expect(effectiveGains({ S: { ...base, gain: 3 }, A: { ...base, mute: true } })).toEqual({ S: 1, A: 0 });
    expect(gainToDb(0)).toBe(-Infinity);
    expect(gainToDb(1)).toBe(0);
    expect(gainToDb(0.5)).toBeCloseTo(-6.02, 2);
  });
});

describe('individual score reference uses playback sounds', () => {
  it('uses the same part timbre, pan and gain without starting the transport', async () => {
    const f = setup({ deferAudio: true });
    const note = f.timeline.notes.find(n => n.partId === 'P1') ?? f.timeline.notes[0]!;
    f.player.setLeadVoices([note.partId]);
    f.player.setMix(note.partId, { gain: 0.42 });
    let finished = 0;
    await f.player.audition(note, latency => { finished = latency; });
    expect(f.transport.state).toBe('stopped');
    expect(f.references).toHaveLength(1);
    const ref = f.references[0]!;
    const normal = f.voices.get(note.partId)!;
    expect(ref.partId).toBe(note.partId);
    expect(ref.voice.timbre).toEqual(normal.timbre);
    expect(ref.voice.pan).toEqual(normal.pan);
    expect(ref.voice.volumeDb).toBeCloseTo(normal.volumeDb);
    expect(ref.voice.triggers).toEqual([[note.midi, 0.6, 0.09]]);
    expect(normal.triggers).toHaveLength(0);
    expect(f.clicks[0]!.clicks).toHaveLength(0);
    expect(f.fades).toHaveLength(0);
    expect(finished).toBe(0);
    f.pendingAudio.shift()!();
    expect(ref.voice.disposed).toBe(true);
    expect(finished).toBe(50);
  });
  it('recreates a playback voice when another score reuses its part id for an instrument', () => {
    const f = setup();
    const note = f.timeline.notes[0]!;
    const previous = f.voices.get(note.partId)!;
    const score = parseMusicXml(readFileSync('tests/fixtures/satb-synthetic.musicxml', 'utf8'));
    const parts = score.parts.map(part => part.id === note.partId
      ? { ...part, kind: 'instrument' as const, family: 'organ' as const } : part);
    f.player.load(f.timeline, parts);
    expect(previous.disposed).toBe(true);
    expect(f.voices.get(note.partId)).not.toBe(previous);
  });
  it('auditions a muted part without changing the mix and cancels before playback', async () => {
    const f = setup({ deferAudio: true });
    const note = f.timeline.notes[0]!;
    f.player.setMix(note.partId, { gain: 0.5, mute: true });
    f.player.setMonitorMuted(true);
    await f.player.audition(note, () => undefined);
    const ref = f.references[0]!.voice;
    expect(ref.volumeDb).toBeCloseTo(gainToDb(0.5));
    expect(f.player.getMix(note.partId)).toMatchObject({ gain: 0.5, mute: true });
    expect(f.voices.get(note.partId)!.volumeDb).toBe(-Infinity);
    await f.player.play();
    expect(ref.disposed).toBe(true);
    expect(f.transport.state).toBe('started');
    f.pendingAudio.shift()!(); // stale completion cannot affect playback
    expect(f.transport.state).toBe('started');
  });
});

describe('player scheduling', () => {
  it('runs the transport at 60 bpm with fine ticks so ticks map to timeline seconds', () => {
    const { transport } = setup();
    expect(transport.PPQ).toBe(PPQ);
    expect(transport.bpm.value).toBe(60);
    expect(msToTicks(1000)).toBe(PPQ);
    const back = ticksToMs(msToTicks(14666.667)); // never before the time asked, within one tick
    expect(back).toBeGreaterThanOrEqual(14666.667);
    expect(back - 14666.667).toBeLessThan(1000 / PPQ);
  });

  it('schedules every sounding note once, plus the end of the piece', () => {
    const { transport, timeline } = setup();
    expect(transport.events).toHaveLength(timeline.notes.length + timeline.beats.length + 1);
    expect(transport.events.map((e) => e.tick).sort((a, b) => a - b)[0]).toBe(0);
    expect(Math.max(...transport.events.map((e) => e.tick))).toBe(msToTicks(timeline.durationMs));
  });

  it('plays each part on its own voice with timeline durations', () => {
    const { transport, voices } = setup();
    transport.fire(0, msToTicks(1));
    expect(voices.get('PS')!.triggers).toEqual([[67, 2 * (60 / 72), 0]]); // G4, a half note at 72 bpm
    expect(voices.get('PA')!.triggers.map((t) => t[0])).toEqual([62]);
    expect(voices.get('PT')!.triggers.map((t) => t[0])).toEqual([59]);
  });

  it('slows down by changing only the transport tempo', () => {
    const { transport, voices, player } = setup();
    player.setTempo(0.5);
    expect(transport.bpm.value).toBe(30);
    transport.fire(0, 1);
    expect(voices.get('PS')!.triggers[0]![1]).toBeCloseTo(2 * 2 * (60 / 72), 6);
    player.setTempo(9);
    expect(player.tempoFactor).toBe(2);
  });

  it('applies volume, mute and solo to the voices', () => {
    const { voices, player } = setup();
    expect(voices.get('PS')!.volumeDb).toBeCloseTo(gainToDb(0.8), 6);
    player.setMix('PT', { solo: true });
    expect(voices.get('PT')!.volumeDb).toBeCloseTo(gainToDb(0.8), 6);
    expect(voices.get('PS')!.volumeDb).toBe(-Infinity);
    player.setMix('PT', { mute: true });
    expect(voices.get('PS')!.volumeDb).toBeCloseTo(gainToDb(0.8), 6);
    player.setMix('PS', { gain: 0.25 });
    expect(voices.get('PS')!.volumeDb).toBeCloseTo(gainToDb(0.25), 6);
    expect(player.getMix('PT')).toEqual({ gain: 0.8, mute: true, solo: true });
  });

  it('does not resume the musical audio clock or lose initial notes while microphone permission/route is pending', async () => {
    let routeReady!: () => void;
    const f = setup();
    const route = new Promise<void>(resolve => { routeReady = resolve; });
    const play = f.player.play(0, () => route);
    await Promise.resolve();
    f.setClock(4);
    expect(f.started()).toBe(0);
    expect(f.transport.state).toBe('stopped');
    expect(f.player.positionMs).toBe(0);
    routeReady();
    await play;
    expect(f.started()).toBe(1);
    expect(f.transport.state).toBe('started');
    f.transport.fire(0, 1);
    expect(f.voices.get('PS')!.triggers).toHaveLength(1);
  });
  it('stop cancels a pending microphone-gated Play', async () => {
    let routeReady!: () => void;
    const f = setup();
    const play = f.player.play(0, () => new Promise<void>(resolve => { routeReady = resolve; }));
    // Drain the sample readiness microtasks so the gate is entered.
    for (let i = 0; i < 8; i++) await Promise.resolve();
    expect(routeReady).toBeTypeOf('function');
    f.player.stop();
    await play;
    routeReady();
    await Promise.resolve();
    expect(f.started()).toBe(0);
    expect(f.transport.state).toBe('stopped');
  });
  it('keeps transport and position stopped until background timbres are ready and voices primed', async () => {
    let ready!: () => void;
    const samples = new Promise<void>(resolve => { ready = resolve; });
    const prepare = vi.fn(() => samples);
    const f = setup({ prepare });
    const background = f.player.prepare(f.timeline, f.score.parts);
    const play = f.player.play();
    await Promise.resolve();
    f.setClock(3);
    expect(f.transport.state).toBe('stopped');
    expect(f.player.positionMs).toBe(0);
    expect(f.voices.get('PS')!.primed).toBe(0);
    expect(prepare).toHaveBeenCalledOnce();
    ready();
    await background;
    await play;
    expect(f.voices.get('PS')!.primed).toBe(1);
    expect(f.transport.state).toBe('started');
    f.transport.fire(0, 1);
    expect(f.voices.get('PS')!.triggers).toHaveLength(1);
  });

  it('never starts a canceled Play after late preparation finishes', async () => {
    let ready!: () => void;
    const f = setup({ prepare: () => new Promise<void>(resolve => { ready = resolve; }) });
    const play = f.player.play();
    f.player.stop();
    await play;
    ready();
    await Promise.resolve();
    expect(f.transport.state).toBe('stopped');
    expect(f.voices.get('PS')!.primed).toBe(0);
  });

  it('starts a prepared fallback only at the deadline if a sample download hangs', async () => {
    vi.useFakeTimers();
    try {
      const f = setup({ prepare: () => new Promise<void>(() => {}) });
      const play = f.player.play();
      await vi.advanceTimersByTimeAsync(PLAY_SAMPLE_BUDGET_MS - 1);
      expect(f.transport.state).toBe('stopped');
      await vi.advanceTimersByTimeAsync(1);
      await play;
      expect(f.transport.state).toBe('started');
      expect(f.voices.get('PS')!.primed).toBe(1);
    } finally { vi.useRealTimers(); }
  });

  it('holds the visible score until the scheduled first attack is heard', async () => {
    const f = setup({ startTime: () => 10.1 });
    f.setClock(10);
    await f.player.play();
    expect(f.transport.startedAt).toBe(10.1);
    f.transport.ticksAt = () => PPQ; // an early clock estimate must not move the score
    f.setClock(10.12);
    expect(f.player.positionMs).toBe(0);
    f.setClock(10.2);
    expect(f.player.positionMs).toBeCloseTo(1000, 0);
  });

  it('unlocks audio on play, pauses, seeks and stops', async () => {
    const { transport, player, started, voices } = setup();
    await player.play();
    expect(started()).toBe(1);
    expect(player.playing).toBe(true);
    player.pause();
    expect(player.playing).toBe(false);
    player.seek(5000);
    expect(transport.ticks).toBe(msToTicks(5000));
    expect(player.positionMs).toBeCloseTo(5000, 0);
    player.seek(-10);
    expect(player.positionMs).toBe(0);
    player.seek(1e9);
    expect(player.positionMs).toBeCloseTo(player.durationMs, 0);
    player.stop();
    expect(transport.ticks).toBe(0);
    expect(voices.get('PS')!.releases).toBeGreaterThan(0);
  });

  it('never asks the transport for a time before the audio clock started', async () => {
    const { transport, player, setClock } = setup();
    // Tone.js has no transport state before time 0 and throws there.
    transport.ticksAt = (time) => {
      if (time < 0) throw new TypeError("undefined is not an object (evaluating 'a.time')");
      return Math.round(time * 1000);
    };
    setClock(0.01); // first Play: current time below the output latency (0.05 s)
    await player.play();
    expect(() => player.positionMs).not.toThrow();
    expect(player.positionMs).toBe(0);
  });

  it('holds the start position right after play, while the clock still reads the old one', async () => {
    const { transport, player, setClock } = setup();
    player.seek(4000);
    await player.play();
    transport.ticksAt = () => 0; // a clock that has not reached the start yet
    expect(player.positionMs).toBeCloseTo(4000, 0);
    setClock(1); // later than the hold
    expect(player.positionMs).toBe(0);
  });

  it('reports the position that is being heard, not the one being scheduled', async () => {
    const { transport, player, setClock } = setup();
    await player.play();
    transport.ticksAt = (time) => Math.round(time * PPQ); // 1 s of audio clock = 1 s of timeline
    setClock(2.05);
    expect(player.positionMs).toBeCloseTo(2000, 0); // 50 ms output latency subtracted
  });

  it('brings back the notes held where playback starts or jumps, for what is left of them', async () => {
    const { transport, voices, player } = setup();
    const halfMs = 2 * (60000 / 72); // the soprano's first G4
    player.seek(800);
    await player.play();
    const at = msToTicks(800);
    transport.fire(at, at + 1);
    expect(voices.get('PS')!.triggers).toEqual([[67, (halfMs - 800) / 1000, at / 1000]]);
    const count = transport.events.length; // the one-off removed itself when it fired
    player.seek(800);
    player.seek(800); // replaced, not added
    expect(transport.events.length).toBe(count + 1);
    player.seek(halfMs - 50); // under 0.1 s left of the G4: not brought back
    const near = msToTicks(halfMs - 50);
    transport.fire(near, near + 1);
    expect(voices.get('PS')!.triggers).toHaveLength(1);
  });

  it('brings back the notes held at the start of a loop on every pass, once', () => {
    const { transport, voices, player } = setup();
    player.setLoop({ startMs: 800, endMs: 3000 });
    const at = msToTicks(800);
    transport.fire(at, at + 1);
    transport.fire(at, at + 1); // the second pass
    expect(voices.get('PS')!.triggers.map((t) => t[0])).toEqual([67, 67]);
    player.setLoop({ startMs: 800, endMs: 2500 });
    transport.fire(at, at + 1);
    expect(voices.get('PS')!.triggers).toHaveLength(3); // the old loop's event is gone
    player.setLoop(null);
    transport.fire(at, at + 1);
    expect(voices.get('PS')!.triggers).toHaveLength(3);
  });

  it('loops a passage and keeps the end-of-piece stop from firing inside it', () => {
    const { transport, player, timeline } = setup();
    let ended = 0;
    player.onEnd(() => ended++);
    player.setLoop({ startMs: 3333.333, endMs: 6666.667 });
    expect(transport.loop).toBe(true);
    expect(transport.loopStart).toBe(`${msToTicks(3333.333)}i`);
    expect(transport.loopEnd).toBe(`${msToTicks(6666.667)}i`);
    expect(transport.ticks).toBe(msToTicks(3333.333)); // moved into the loop
    transport.fire(msToTicks(timeline.durationMs), msToTicks(timeline.durationMs) + 1);
    expect(ended).toBe(0);
    player.setLoop(null);
    expect(transport.loop).toBe(false);
    transport.fire(msToTicks(timeline.durationMs), msToTicks(timeline.durationMs) + 1);
    expect(ended).toBe(1);
    expect(transport.state).toBe('stopped');
    expect(transport.ticks).toBe(0);
    player.setLoop({ startMs: 5, endMs: 5 });
    expect(player.loop).toBeNull();
  });
});

describe('lead voice sound', () => {
  it('plays the chosen voice with the lead sound in the middle and the others soft at the sides', () => {
    const { voices, player } = setup();
    const ids = [...voices.keys()];
    expect(ids.every((id) => voices.get(id)!.timbre === 'normal')).toBe(true);
    player.setLeadVoices([ids[2]!]);
    expect(voices.get(ids[2]!)!.timbre).toBe('lead');
    expect(voices.get(ids[2]!)!.pan).toBe(0);
    const others = ids.filter((id) => id !== ids[2]).map((id) => voices.get(id)!);
    expect(others.every((v) => v.timbre === 'background')).toBe(true);
    expect(others.map((v) => Math.sign(v.pan))).toEqual([-1, 1, -1]);
    player.setLeadVoices([]);
    expect(ids.every((id) => voices.get(id)!.timbre === 'normal' && voices.get(id)!.pan === 0)).toBe(true);
  });
});

describe('metronome', () => {
  it('clicks on every beat only when switched on, accenting the first beat of each bar', () => {
    const { transport, player, clicks, timeline } = setup();
    const click = clicks[0]!; // the playback click, created when the score loads
    transport.fire(0, msToTicks(timeline.durationMs));
    expect(click.clicks).toHaveLength(0);
    player.setMetronome({ on: true });
    transport.fire(0, msToTicks(timeline.durationMs));
    expect(click.clicks).toHaveLength(timeline.beats.length);
    expect(click.clicks.filter(([accent]) => accent)).toHaveLength(timeline.measures.length);
    player.setMetronome({ gain: 0.5 });
    expect(click.volumeDb).toBeCloseTo(gainToDb(0.5), 6);
  });

  it('temporarily silences playback and clicks for tuning without changing the mix or transport', async () => {
    const { player, voices, clicks, transport } = setup();
    player.setMix('PS', { gain: 0.4 });
    player.setMetronome({ on: true, gain: 0.6 });
    await player.play();
    player.setMonitorMuted(true);
    expect(player.playing).toBe(true);
    expect(transport.state).toBe('started');
    expect([...voices.values()].every((voice) => voice.volumeDb === -Infinity)).toBe(true);
    expect(clicks[0]!.volumeDb).toBe(-Infinity);
    player.setMix('PS', { gain: 0.3 });
    player.setMetronome({ gain: 0.5 });
    expect(voices.get('PS')!.volumeDb).toBe(-Infinity);
    expect(clicks[0]!.volumeDb).toBe(-Infinity);
    player.setMonitorMuted(false);
    expect(player.getMix('PS').gain).toBe(0.3);
    expect(voices.get('PS')!.volumeDb).toBeCloseTo(gainToDb(0.3));
    expect(clicks[0]!.volumeDb).toBeCloseTo(gainToDb(0.5));
  });

  it('starts the music at once on play, with no click when the metronome is off', async () => {
    const { transport, player, clicks, timeline } = setup();
    await player.play();
    expect(transport.state).toBe('started');
    expect(transport.startedAt).toBeUndefined(); // started now, not at a later audio time
    expect(transport.ticks).toBe(0);
    expect(clicks).toHaveLength(1); // only the metronome's own sound, created with the score
    transport.fire(0, msToTicks(timeline.durationMs));
    expect(clicks[0]!.clicks).toHaveLength(0);
  });

  it('pauses and resumes from the same place', async () => {
    const { transport, player } = setup();
    player.seek(3333.333);
    await player.play();
    player.pause();
    expect(player.playing).toBe(false);
    expect(transport.ticks).toBe(msToTicks(3333.333));
  });
});

describe('eased loudness follows the tempo', () => {
  it('uses 0.3 of a beat per stage, at the rehearsal speed, between 0.06 and 0.4 s', () => {
    expect(dynamicsTimeConstant(60000 / 72, 1)).toBeCloseTo(0.25, 3);
    expect(dynamicsTimeConstant(500, 1)).toBeCloseTo(0.15);
    expect(dynamicsTimeConstant(500, 0.5)).toBeCloseTo(0.3);
    expect(dynamicsTimeConstant(500, 0.25)).toBe(0.4);
    expect(dynamicsTimeConstant(100, 2)).toBe(0.06);
  });

  it('measures the beat that holds a moment', () => {
    const beats = [0, 500, 1000, 1800, 2600].map((startMs) => ({ startMs }));
    expect(beatLengthAt(beats, 0)).toBe(500);
    expect(beatLengthAt(beats, 1200)).toBe(800);
    expect(beatLengthAt(beats, 9999)).toBe(800);
    expect(beatLengthAt([], 10)).toBe(500);
  });
});

describe('instant pause', () => {
  it('stops the transport at the audio clock\'s present and fades the sound out at once', async () => {
    const { player, transport, fades, setClock } = setup();
    setClock(5);
    await player.play();
    expect(fades.at(-1)).toEqual(['unmute', 5]);
    setClock(7.25);
    player.pause();
    expect(transport.pausedAt).toBe(7.25);
    expect(fades.at(-1)).toEqual(['mute', 7.25]);
  });

  it('lets go of notes queued just before the pause', async () => {
    const { player, voices, setClock, pendingAudio } = setup({ deferAudio: true });
    setClock(1);
    await player.play();
    player.pause();
    const before = [...voices.values()].map((v) => v.releases);
    for (const fn of pendingAudio.splice(0)) fn();
    expect([...voices.values()].map((v) => v.releases)).toEqual(before.map((n) => n + 1));
  });
});

describe('dragging the held music, like a DJ', () => {
  it('plays the notes passed going forward, short, and nothing going back', async () => {
    const { player, voices, timeline, fades } = setup();
    const count = () => [...voices.values()].reduce((n, v) => n + v.triggers.length, 0);
    const firstAfter = timeline.notes.find((n) => n.startMs > 0)!.startMs;
    player.scrub(0, firstAfter, 1);
    const passed = timeline.notes.filter((n) => n.startMs > 0 && n.startMs <= firstAfter).length;
    expect(count()).toBe(passed);
    expect([...voices.values()].flatMap((v) => v.triggers).every(([, sec]) => sec <= 0.4)).toBe(true);
    expect(fades.at(-1)?.[0]).toBe('unmute');
    player.scrub(firstAfter, 0, 1); // back: silent
    expect(count()).toBe(passed);
    player.scrub(0, firstAfter, 40); // far too fast: silent
    expect(count()).toBe(passed);
  });

  it('starts moving music ahead by the time until it is heard, and keeps it moving meanwhile', async () => {
    const { transport, player, setClock } = setup();
    setClock(10);
    player.seek(4000);
    await player.play(1000);
    transport.ticksAt = () => 0; // the clock has not reached the start yet
    expect(player.positionMs).toBeCloseTo(4000, 0); // output latency 0.05 s
    setClock(10.03);
    expect(player.positionMs).toBeCloseTo(4030, 0);
  });

  it('gets softer the faster the score moves', async () => {
    const { scrubGain } = await import('../src/audio/player');
    expect(scrubGain(1)).toBe(1);
    expect(scrubGain(2)).toBe(1);
    expect(scrubGain(8)).toBeCloseTo(0.25);
    expect(scrubGain(20)).toBe(0);
    expect(scrubGain(0)).toBe(0);
  });
});

it('pitch challenge sustains the reference, resumes held notes, restarts, and suppresses the metronome', async () => {
  const { player, transport, voices, clicks } = setup();
  const score = parseMusicXml(readFileSync('public/scores/exercise-pitch-game.musicxml', 'utf8'));
  const timeline = buildTimeline(score);
  player.load(timeline, score.parts);
  player.setPitchGame(true);
  player.setMetronome({ on: true });
  await player.play();
  transport.fire(0, msToTicks(40000));
  const voice = voices.get(score.parts[0]!.id)!;
  expect(voice.triggers).toHaveLength(10);
  expect(voice.triggers.every(t => t[1] === 4)).toBe(true);
  expect(voice.volumeDb).toBeCloseTo(gainToDb(0.8 * 0.4));
  expect(clicks[0]!.clicks).toHaveLength(0);
  player.pause();
  player.seek(2000);
  await player.play();
  transport.fire(msToTicks(2000), msToTicks(3000));
  expect(voice.triggers).toHaveLength(11);
  expect(voice.triggers.at(-1)?.[1]).toBe(2);
  player.stop(); // reset during a running game
  expect(player.playing).toBe(false);
  expect(player.positionMs).toBe(0);
  await player.play();
  transport.fire(0, msToTicks(1000));
  expect(voice.triggers.at(-1)?.[1]).toBe(4);
  expect(clicks[0]!.clicks).toHaveLength(0);
  player.setPitchGame(false);
  expect(voice.volumeDb).toBeCloseTo(gainToDb(0.8));
  player.stop();
  await player.play();
  transport.fire(0, msToTicks(1000));
  expect(voice.triggers.at(-1)?.[1]).toBe(4);
  expect(clicks[0]!.clicks).toHaveLength(1);
});
