// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { clearSampleDownloads } from '../src/audio/samples';
import { GRAPH_TONE_SEC, PitchGraphTone, graphReferenceSample, graphLoop } from '../src/audio/pitch-graph-tone';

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
    expect(voice.type).toBe('triangle');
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
  it('selects recorded clarinet files throughout the full graph register', () => {
    expect(graphReferenceSample(65.40639132514966).file).toBe('samples/clarinet/C2.mp3');
    expect(graphReferenceSample(440)).toEqual({root:69,file:'samples/clarinet/A4.mp3',rate:1});
    expect(graphReferenceSample(1975.533205024496).file).toBe('samples/clarinet/C7.mp3');
  });
  it('aligns a sustained recording loop to similar waveform phase', () => {
    const rate = 12000, hz = 440;
    const data = Float32Array.from({length:rate*5},(_,i)=>Math.sin(2*Math.PI*hz*i/rate));
    const buffer = {duration:5,sampleRate:rate,getChannelData:()=>data} as unknown as AudioBuffer;
    const [start,end] = graphLoop(buffer,69);
    expect(start).toBe(1.5);
    expect(end).toBeGreaterThan(3.45);
    expect(Math.abs(data[Math.round(start*rate)]! - data[Math.round(end*rate)]!)).toBeLessThan(.15);
  });

  it('actually plays the low recorded sample in a looping buffer source rather than an oscillator', async () => {
    const f = fixture(), context = f.context();
    const rate=8000;
    const data=Float32Array.from({length:rate*5},(_,i)=>Math.sin(2*Math.PI*65.406391325*i/rate));
    const buffer={duration:5,sampleRate:rate,getChannelData:()=>data};
    const source={ buffer:null, playbackRate:{value:0}, loop:false, loopStart:0,loopEnd:0,
      connect:vi.fn(),disconnect:vi.fn(),start:vi.fn(),stop:vi.fn(),onended:null };
    Object.assign(context,{createBufferSource:vi.fn(()=>source),decodeAudioData:vi.fn(async()=>buffer)});
    const fetcher=vi.fn(async(_url: string)=>({ok:true,arrayBuffer:async()=>new ArrayBuffer(10)}));
    vi.stubGlobal('fetch',fetcher);
    clearSampleDownloads();
    const tone=new PitchGraphTone(()=>context,f.changed);
    try {
      await tone.play(65.40639132514966,'continuous');
      expect(fetcher.mock.calls[0]?.[0]).toContain('samples/clarinet/C2.mp3');
      expect(source.buffer).toBe(buffer);
      expect(source.loop).toBe(true);
      expect(source.playbackRate.value).toBeCloseTo(1);
      expect(source.stop).not.toHaveBeenCalled();
      expect(f.voices).toHaveLength(0);
      tone.stop();
      expect(source.stop).toHaveBeenCalled();
    } finally { tone.stop(); clearSampleDownloads(); vi.unstubAllGlobals(); }
  });

});
