import { describe, expect, it, vi } from 'vitest';
import { GRAPH_TONE_SEC, PitchGraphTone } from '../src/audio/pitch-graph-tone';

function fixture() {
  const voices: Array<ReturnType<typeof oscillator>> = [];
  const gains: Array<ReturnType<typeof gain>> = [];
  function oscillator() {
    return { type: '', frequency: { value: 0 }, connect: vi.fn(), disconnect: vi.fn(),
      start: vi.fn(), stop: vi.fn(), onended: null as (() => void) | null };
  }
  function gain() {
    return { connect: vi.fn(), disconnect: vi.fn(),
      gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() } };
  }
  const context = {
    state: 'running', currentTime: 10, destination: {}, resume: vi.fn(async () => undefined),
    createOscillator: () => { const voice = oscillator(); voices.push(voice); return voice; },
    createGain: () => { const g = gain(); gains.push(g); return g; },
  };
  const changed = vi.fn();
  return { context: () => context as unknown as AudioContext, voices, gains, changed };
}

describe('pitch graph reference', () => {
  it('plays the exact selected frequency for two seconds and resets on ending', async () => {
    const f = fixture();
    const tone = new PitchGraphTone(f.context, f.changed);
    await tone.play(440, 'short');
    const voice = f.voices[0]!;
    expect(voice.frequency.value).toBe(440);
    expect(voice.type).toBe('sine');
    expect(voice.start).toHaveBeenCalledWith(10);
    expect(voice.stop).toHaveBeenCalledWith(10 + GRAPH_TONE_SEC);
    expect(f.changed).toHaveBeenLastCalledWith('short');
    voice.onended!();
    expect(f.changed).toHaveBeenLastCalledWith(null);
  });

  it('sustains indefinitely, switches without overlap, and stops on demand', async () => {
    const f = fixture();
    const tone = new PitchGraphTone(f.context, f.changed);
    await tone.play(220, 'continuous');
    const old = f.voices[0]!;
    expect(old.stop).not.toHaveBeenCalled();
    await tone.play(330, 'short');
    expect(old.disconnect).toHaveBeenCalled();
    expect(old.stop).toHaveBeenCalled();
    old.onended!();
    expect(f.changed).toHaveBeenLastCalledWith('short');
    tone.stop();
    expect(f.voices[1]!.disconnect).toHaveBeenCalled();
    expect(f.changed).toHaveBeenLastCalledWith(null);
  });

  it('does not start a canceled tone after permission/route settling', async () => {
    const f = fixture();
    let ready!: () => void;
    const tone = new PitchGraphTone(f.context, f.changed, () => new Promise(resolve => { ready = resolve; }));
    const pending = tone.play(440, 'continuous');
    await Promise.resolve();
    tone.stop();
    ready();
    await pending;
    expect(f.voices).toHaveLength(0);
    expect(f.changed).toHaveBeenLastCalledWith(null);
  });
});
