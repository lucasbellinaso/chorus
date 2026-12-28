import { describe, expect, it, vi } from 'vitest';
import { TunerCapture, HIGH_PASS_HZ, LOW_PASS_HZ, BUTTERWORTH_Q_DB, tunerPassband } from '../src/tuner/capture';

function fake() {
  const track = { stop: vi.fn(), addEventListener: vi.fn() };
  const stream = { getTracks: () => [track] } as unknown as MediaStream;
  const analyser = { fftSize: 0, disconnect: vi.fn(), getFloatTimeDomainData: vi.fn() };
  const source = { connect: vi.fn(), disconnect: vi.fn() };
  const filter = () => ({ type: '', frequency: { value: 0 }, Q: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() });
  const filters = Array.from({ length: 4 }, filter);
  let nextFilter = 0;
  const createBiquadFilter = vi.fn(() => filters[nextFilter++]!);
  const context = {
    sampleRate: 48000, state: 'running', resume: vi.fn(async () => undefined), close: vi.fn(async () => undefined),
    createBiquadFilter, createAnalyser: () => analyser, createMediaStreamSource: () => source,
  };
  const deps = { context: vi.fn(() => context as unknown as AudioContext), microphone: vi.fn(async () => stream) };
  return { track, stream, analyser, filters, source, context, deps };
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
      expect(node.connect).toHaveBeenCalledExactlyOnceWith(f.filters[i + 1] ?? f.analyser);
      expect(node.type).toBe(i < 2 ? 'highpass' : 'lowpass');
      expect(node.frequency.value).toBe(i < 2 ? HIGH_PASS_HZ : LOW_PASS_HZ);
      expect(node.Q.value).toBeCloseTo(BUTTERWORTH_Q_DB[i % 2]!);
    }
    capture.stop();
    expect(capture.state).toBe('off');
    expect(f.track.stop).toHaveBeenCalledOnce();
    expect(f.source.disconnect).toHaveBeenCalledOnce();
    for (const node of f.filters) expect(node.disconnect).toHaveBeenCalledOnce();
    expect(f.context.close).toHaveBeenCalledOnce();
  });
  it('tracks the target pitch while preserving both octaves and margin', async () => {
    const f = fake();
    const capture = new TunerCapture(vi.fn(), f.deps);
    capture.setTargetHz(440);
    await capture.start();
    const a = tunerPassband(440, 48000);
    expect(a.low).toBeLessThan(220);
    expect(a.high).toBeGreaterThan(880);
    expect(a.high).toBeLessThan(1175);
    expect(f.filters.map(node => node.frequency.value)).toEqual([a.low, a.low, a.high, a.high]);
    capture.setTargetHz(220);
    const b = tunerPassband(220, 48000);
    expect(b.low).toBeCloseTo(a.low / 2);
    expect(b.high).toBeCloseTo(a.high / 2);
    expect(f.filters.map(node => node.frequency.value)).toEqual([b.low, b.low, b.high, b.high]);
    capture.setTargetHz(undefined);
    expect(f.filters.map(node => node.frequency.value)).toEqual([HIGH_PASS_HZ, HIGH_PASS_HZ, LOW_PASS_HZ, LOW_PASS_HZ]);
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
