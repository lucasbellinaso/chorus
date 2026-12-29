import { describe, expect, it, vi } from 'vitest';
import { BAND_Q, BAND_SECTIONS, octaveCenters } from '../src/tuner/octave-bank';
import { TunerCapture, HIGH_PASS_HZ, LOW_PASS_HZ, BUTTERWORTH_Q_DB } from '../src/tuner/capture';

function fake() {
  const track = { stop: vi.fn(), addEventListener: vi.fn() };
  const stream = { getTracks: () => [track] } as unknown as MediaStream;
  const analysers = Array.from({ length: 4 }, () => ({ fftSize: 0, disconnect: vi.fn(), getFloatTimeDomainData: vi.fn() }));
  let nextAnalyser = 0;
  const source = { connect: vi.fn(), disconnect: vi.fn() };
  const filter = () => ({ type: '', frequency: { value: 0 }, Q: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() });
  const filters = Array.from({ length: 4 + 3 * BAND_SECTIONS }, filter);
  let nextFilter = 0;
  const createBiquadFilter = vi.fn(() => filters[nextFilter++]!);
  const context = {
    sampleRate: 48000, state: 'running', resume: vi.fn(async () => undefined), close: vi.fn(async () => undefined),
    createBiquadFilter, createAnalyser: () => analysers[nextAnalyser++]!, createMediaStreamSource: () => source,
  };
  const deps = { context: vi.fn(() => context as unknown as AudioContext), microphone: vi.fn(async () => stream) };
  return { track, stream, analysers, filters, source, context, deps };
}

describe('microphone capture lifetime', () => {
  it('does not request permission on construction, stops capture and context, never connects to output', async () => {
    const f = fake();
    const capture = new TunerCapture(vi.fn(), f.deps);
    expect(f.deps.microphone).not.toHaveBeenCalled();
    await capture.start();
    expect(capture.state).toBe('active');
    expect(f.source.connect).toHaveBeenCalledExactlyOnceWith(f.filters[0]);
    for (let i = 0; i < 4; i++) {
      const node = f.filters[i]!;
      if (i < 3) expect(node.connect).toHaveBeenCalledExactlyOnceWith(f.filters[i + 1]);
      else expect(node.connect).toHaveBeenCalledWith(f.analysers[0]);
      expect(node.type).toBe(i < 2 ? 'highpass' : 'lowpass');
      expect(node.frequency.value).toBe(i < 2 ? HIGH_PASS_HZ : LOW_PASS_HZ);
      expect(node.Q.value).toBeCloseTo(BUTTERWORTH_Q_DB[i % 2]!);
    }
    for (let band = 0; band < 3; band++) {
      const start = 4 + band * BAND_SECTIONS;
      expect(f.filters[3]!.connect).toHaveBeenCalledWith(f.filters[start]);
      for (let section = 0; section < BAND_SECTIONS; section++) {
        const filter = f.filters[start + section]!;
        expect(filter.type).toBe('bandpass');
        expect(filter.Q.value).toBeCloseTo(BAND_Q);
        expect(filter.connect).toHaveBeenCalledExactlyOnceWith(section + 1 === BAND_SECTIONS ? f.analysers[band + 1] : f.filters[start + section + 1]);
      }
    }
    capture.stop();
    expect(capture.state).toBe('off');
    expect(f.track.stop).toHaveBeenCalledOnce();
    expect(f.source.disconnect).toHaveBeenCalledOnce();
    for (const node of f.filters) expect(node.disconnect).toHaveBeenCalledOnce();
    for (const analyser of f.analysers) expect(analyser.disconnect).toHaveBeenCalledOnce();
    expect(f.context.close).toHaveBeenCalledOnce();
  });
  it('inserts a two-input worklet before the filters, uses a silent sink and restores direct capture on worklet failure', async () => {
    const f = fake();
    const gainNode = () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() });
    const bus = gainNode(), sink = gainNode();
    let processorError: (() => void) | undefined;
    const worklet = {
      connect: vi.fn(), disconnect: vi.fn(),
      port: { postMessage: vi.fn(), close: vi.fn() },
      addEventListener: vi.fn((name: string, callback: () => void) => { processorError = callback; }),
    };
    const Worklet = vi.fn(function () { return worklet; });
    vi.stubGlobal('AudioWorkletNode', Worklet);
    const destination = {};
    const ctx = Object.assign(f.context, {
      destination, audioWorklet: { addModule: vi.fn(async () => undefined) },
      createGain: vi.fn().mockReturnValueOnce(bus).mockReturnValueOnce(sink),
    }) as unknown as AudioContext;
    const capture = new TunerCapture(vi.fn(), { ...f.deps, context: () => ctx });
    try {
      await capture.start();
      expect(capture.echoAvailable).toBe(true);
      expect(f.source.connect).toHaveBeenCalledWith(worklet, 0, 0);
      expect(bus.connect).toHaveBeenCalledWith(worklet, 0, 1);
      expect(worklet.connect).toHaveBeenCalledWith(f.filters[0]);
      expect(sink.gain.value).toBe(0);
      expect(sink.connect).toHaveBeenCalledWith(destination);
      capture.calibrateEcho(650);
      expect(worklet.port.postMessage).toHaveBeenCalledWith({ calibrationMs: 650 });
      processorError!();
      expect(capture.echoAvailable).toBe(false);
      expect(f.source.connect).toHaveBeenCalledWith(f.filters[0]);
      expect(bus.disconnect).toHaveBeenCalledWith(worklet);
      expect(worklet.port.close).toHaveBeenCalled();
    } finally { capture.stop(); vi.unstubAllGlobals(); }
  });
  it('disconnects shared-context microphone nodes without closing the playback context', async () => {
    const f = fake();
    const capture = new TunerCapture(vi.fn(), { ...f.deps, ownsContext: false });
    await capture.start();
    capture.stop();
    expect(f.track.stop).toHaveBeenCalledOnce();
    expect(f.source.disconnect).toHaveBeenCalledOnce();
    expect(f.context.close).not.toHaveBeenCalled();
  });
  it('does not close the shared playback context if mic permission is denied', async () => {
    const f = fake();
    f.deps.microphone.mockRejectedValue(Object.assign(new Error(), { name: 'NotAllowedError' }));
    const capture = new TunerCapture(vi.fn(), { ...f.deps, ownsContext: false });
    await capture.start();
    expect(capture.state).toBe('denied');
    expect(f.context.close).not.toHaveBeenCalled();
  });
  it('tracks the target pitch while preserving both octaves and margin', async () => {
    const f = fake();
    const capture = new TunerCapture(vi.fn(), f.deps);
    capture.setTargetHz(440);
    await capture.start();
    expect(octaveCenters(440, 48000)).toEqual([220, 440, 880]);
    expect(f.filters.slice(4).map(node => node.frequency.value)).toEqual([220, 220, 220, 440, 440, 440, 880, 880, 880]);
    capture.setTargetHz(220);
    expect(f.filters.slice(4).map(node => node.frequency.value)).toEqual([110, 110, 110, 220, 220, 220, 440, 440, 440]);
    expect(f.filters.slice(0, 4).map(node => node.frequency.value)).toEqual([HIGH_PASS_HZ, HIGH_PASS_HZ, LOW_PASS_HZ, LOW_PASS_HZ]);
    capture.setTargetHz(undefined);
    expect(octaveCenters(undefined, 48000)).toEqual([undefined, undefined, undefined]);
    expect(capture.sample()).toBeNull();
    capture.stop();
  });
  it('stops a stream arriving after the user cancels permission', async () => {
    const f = fake();
    let resolve!: (stream: MediaStream) => void;
    f.deps.microphone.mockImplementation(() => new Promise((r) => { resolve = r; }));
    const capture = new TunerCapture(vi.fn(), f.deps);
    const started = capture.start();
    expect(capture.state).toBe('requesting');
    capture.stop();
    resolve(f.stream);
    await started;
    expect(f.track.stop).toHaveBeenCalledOnce();
    expect(f.source.connect).not.toHaveBeenCalled();
    expect(capture.state).toBe('off');
  });
  it('releases the context if permission is denied', async () => {
    const f = fake();
    f.deps.microphone.mockRejectedValue(Object.assign(new Error(), { name: 'NotAllowedError' }));
    const capture = new TunerCapture(vi.fn(), f.deps);
    await capture.start();
    expect(capture.state).toBe('denied');
    expect(f.context.close).toHaveBeenCalledOnce();
  });
  it('also stops a late stream when AudioContext.resume fails', async () => {
    const f = fake();
    let resolve!: (stream: MediaStream) => void;
    f.deps.microphone.mockImplementation(() => new Promise((r) => { resolve = r; }));
    f.context.resume.mockRejectedValue(new Error('unavailable'));
    const capture = new TunerCapture(vi.fn(), f.deps);
    await capture.start();
    resolve(f.stream);
    await Promise.resolve();
    expect(capture.state).toBe('unavailable');
    expect(f.track.stop).toHaveBeenCalledOnce();
  });
});
