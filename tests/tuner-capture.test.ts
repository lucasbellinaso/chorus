import { describe, expect, it, vi } from 'vitest';
import { TunerCapture, HIGH_PASS_HZ, LOW_PASS_HZ, BUTTERWORTH_Q_DB } from '../src/tuner/capture';

function fake() {
  const track = { stop: vi.fn(), addEventListener: vi.fn() };
  const stream = { getTracks: () => [track] } as unknown as MediaStream;
  const analyser = { fftSize: 0, disconnect: vi.fn(), getFloatTimeDomainData: vi.fn() };
  const source = { connect: vi.fn(), disconnect: vi.fn() };
  const filter = () => ({ type: '', frequency: { value: 0 }, Q: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() });
  const highPass = filter(), lowPass = filter();
  const createBiquadFilter = vi.fn().mockReturnValueOnce(highPass).mockReturnValueOnce(lowPass);
  const context = {
    sampleRate: 48000, state: 'running', resume: vi.fn(async () => undefined), close: vi.fn(async () => undefined),
    createBiquadFilter, createAnalyser: () => analyser, createMediaStreamSource: () => source,
  };
  const deps = { context: vi.fn(() => context as unknown as AudioContext), microphone: vi.fn(async () => stream) };
  return { track, stream, analyser, highPass, lowPass, source, context, deps };
}

describe('microphone capture lifetime', () => {
  it('does not request permission on construction, stops capture and context, never connects to output', async () => {
    const f = fake();
    const capture = new TunerCapture(vi.fn(), f.deps);
    expect(f.deps.microphone).not.toHaveBeenCalled();
    await capture.start();
    expect(capture.state).toBe('active');
    expect(f.source.connect).toHaveBeenCalledExactlyOnceWith(f.highPass);
    expect(f.highPass.connect).toHaveBeenCalledExactlyOnceWith(f.lowPass);
    expect(f.lowPass.connect).toHaveBeenCalledExactlyOnceWith(f.analyser);
    expect(f.highPass.type).toBe('highpass');
    expect(f.highPass.frequency.value).toBe(HIGH_PASS_HZ);
    expect(f.lowPass.type).toBe('lowpass');
    expect(f.lowPass.frequency.value).toBe(LOW_PASS_HZ);
    expect(f.highPass.Q.value).toBeCloseTo(BUTTERWORTH_Q_DB);
    expect(f.lowPass.Q.value).toBeCloseTo(BUTTERWORTH_Q_DB);
    capture.stop();
    expect(capture.state).toBe('off');
    expect(f.track.stop).toHaveBeenCalledOnce();
    expect(f.source.disconnect).toHaveBeenCalledOnce();
    expect(f.highPass.disconnect).toHaveBeenCalledOnce();
    expect(f.lowPass.disconnect).toHaveBeenCalledOnce();
    expect(f.context.close).toHaveBeenCalledOnce();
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
