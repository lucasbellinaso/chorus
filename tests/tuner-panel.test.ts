// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTunerPanel, type TunerSnapshot } from '../src/ui/tuner-panel';
import { setLocale } from '../src/i18n';
import { CAPTURE_ROUTE_SETTLE_MS } from '../src/audio/capture-route';

describe('optional tuner panel', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setLocale('pt');
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('a requested panel waits for a playback/setting gesture, then auto-starts without a microphone toggle', async () => {
    const track = { stop: vi.fn(), addEventListener: vi.fn() };
    const stream = { getTracks: () => [track] } as unknown as MediaStream;
    let hz = 440;
    const rate = 48000;
    const analyser = {
      fftSize: 0, disconnect: vi.fn(),
      getFloatTimeDomainData(buffer: Float32Array) {
        for (let i = 0; i < buffer.length; i++) buffer[i] = 0.2 * Math.sin(2 * Math.PI * hz * i / rate);
      },
    };
    const node = () => ({ type: '', Q: { value: 0 }, frequency: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() });
    const context = {
      sampleRate: rate, state: 'running',
      resume: vi.fn(async () => undefined), close: vi.fn(async () => undefined),
      createBiquadFilter: node, createAnalyser: () => analyser, createMediaStreamSource: node,
    };
    const deps = { microphone: vi.fn(async () => stream), context: () => context as unknown as AudioContext };
    let snapshot: TunerSnapshot = {
      target: { kind: 'note', midi: 69, partId: 'P1', eventId: 'one', startMs: 0, endMs: 3000 },
      ms: 0, playing: false, tempoFactor: 1,
    };
    const monitor = vi.fn();
    const onSample = vi.fn();
    const panel = createTunerPanel(() => snapshot, deps, monitor, onSample);
    document.body.append(panel.element);
    const status = () => panel.element.querySelector('.tuner-status')?.textContent;
    const reading = () => panel.element.querySelector('.tuner-reading')?.textContent;
    const band = panel.element.querySelector<HTMLElement>('.tuner-band')!;
    expect(band.style.top).toBe('35%');
    expect(band.style.bottom).toBe('35%');
    expect(panel.element.hidden).toBe(true);
    panel.setVisible(true); // same operation as opening ?tuner=1
    expect(status()).toBe('Toque em uma nota ou em Reproduzir');
    expect(deps.microphone).not.toHaveBeenCalled();
    expect(monitor).not.toHaveBeenCalled();
    expect(panel.element.querySelector('.tuner-mic')).toBeNull();
    expect(panel.element.querySelector<HTMLButtonElement>('.tuner-monitor')!.hidden).toBe(true);
    panel.activate(); // explicit Play or enabling the tuner in settings
    panel.activate(); // repeated gesture cannot open a second capture
    const audioReady = vi.fn();
    const route = panel.waitForAudioReady().then(audioReady);
    await vi.advanceTimersByTimeAsync(350);
    expect(audioReady).not.toHaveBeenCalled(); // capture is active, but route still settling
    await vi.advanceTimersByTimeAsync(CAPTURE_ROUTE_SETTLE_MS - 350);
    await route;
    expect(audioReady).toHaveBeenCalledOnce();
    await panel.waitForAudioReady(); // already active/settled, no further wait
    expect(deps.microphone).toHaveBeenCalledOnce();
    expect(panel.element.querySelector('.tuner-target')?.textContent).toBe('Lá4');
    expect(status()).toBe('Afinado');
    panel.setReferencePlaying(true);
    await vi.advanceTimersByTimeAsync(600);
    expect(status()).toBe('Ouça a nota…');
    expect(reading()).toBe('—'); // even a perfectly pitched speaker tone is excluded
    panel.setReferencePlaying(false, 50);
    await vi.advanceTimersByTimeAsync(300);
    expect(reading()).toBe('—'); // microphone window + acoustic/output tail
    await vi.advanceTimersByTimeAsync(150);
    expect(status()).toBe('Afinado');
    expect(panel.element.querySelector<HTMLButtonElement>('.tuner-monitor')!.hidden).toBe(false);
    hz = 220;
    await vi.advanceTimersByTimeAsync(300);
    expect(status()).toBe('Afinado');
    expect(reading()).toMatch(/^[-+]?0 ¢$/);
    expect(panel.element.querySelector('.tuner-octave')?.textContent).toBe('1 oitava abaixo');
    // The beginner game accepts ±30 cents, including another octave,
    // with the visible band and the scoring callback in agreement.
    hz = 220 * 2 ** (25 / 1200);
    snapshot = { ...snapshot, pitchGame: true, playing: true, ms: 100 };
    await vi.advanceTimersByTimeAsync(350);
    expect(band.style.top).toBe('20%');
    expect(status()).toBe('Aguardando nota…');
    expect(onSample).toHaveBeenLastCalledWith(snapshot, false);
    snapshot = { ...snapshot, ms: 500 };
    await vi.advanceTimersByTimeAsync(400);
    expect(status()).toBe('Afinado');
    expect(onSample).toHaveBeenLastCalledWith(snapshot, true);
    hz = 220 * 2 ** (40 / 1200);
    await vi.advanceTimersByTimeAsync(400);
    expect(status()).toBe('Agudo');
    expect(onSample).toHaveBeenLastCalledWith(snapshot, false);
    hz = 220 * 2 ** (-25 / 1200);
    await vi.advanceTimersByTimeAsync(800);
    expect(status()).toBe('Afinado');
    expect(onSample).toHaveBeenLastCalledWith(snapshot, true);
    snapshot = { ...snapshot, pitchGame: false, playing: false, ms: 0 };
    await vi.advanceTimersByTimeAsync(350);
    expect(band.style.top).toBe('35%');
    expect(status()).toBe('Grave');
    expect(onSample).toHaveBeenLastCalledWith(snapshot, false);
    hz = 220;
    await vi.advanceTimersByTimeAsync(700);
    expect(status()).toBe('Afinado');
    expect(monitor).not.toHaveBeenCalled(); // accompaniment stays on by default
    const sound = panel.element.querySelector<HTMLButtonElement>('.tuner-monitor')!;
    expect(sound.textContent).toBe('Som ligado');
    expect(sound.getAttribute('aria-pressed')).toBe('true');
    sound.click();
    expect(monitor).toHaveBeenLastCalledWith(true);
    expect(sound.textContent).toBe('Som desligado');
    sound.click();
    expect(monitor).toHaveBeenLastCalledWith(false);
    sound.click(); // verify hiding restores a deliberately muted accompaniment
    expect(monitor).toHaveBeenLastCalledWith(true);
    snapshot = { ...snapshot, target: { kind: 'rest' }, ms: 3100 };
    await vi.advanceTimersByTimeAsync(100);
    expect(status()).toBe('Sem nota-alvo');
    expect(reading()).toBe('—');
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(track.stop).toHaveBeenCalledOnce();
    expect(context.close).toHaveBeenCalledOnce();
    expect(monitor).toHaveBeenLastCalledWith(false);
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(status()).toBe('Toque em uma nota ou em Reproduzir');
    expect(deps.microphone).toHaveBeenCalledOnce(); // no automatic restart
    panel.activate(); // a new explicit gesture resumes after returning
    await vi.advanceTimersByTimeAsync(350);
    expect(deps.microphone).toHaveBeenCalledTimes(2);
    expect(sound.textContent).toBe('Som ligado');
    panel.setVisible(false);
    expect(track.stop).toHaveBeenCalledTimes(2);
    panel.activate(); // a hidden tuner cannot capture
    expect(deps.microphone).toHaveBeenCalledTimes(2);
  });
});
