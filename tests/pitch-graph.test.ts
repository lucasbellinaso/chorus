// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { createPitchGraph } from '../src/ui/pitch-graph';
import { setLocale } from '../src/i18n';

describe('pitch graph miniapp', () => {
  it('requests permission only on opening, resets the target and stops a late mic stream when closed', async () => {
    vi.useFakeTimers();
    setLocale('pt');
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    const stop = vi.fn();
    let deliver!: (value: MediaStream) => void;
    const microphone = vi.fn(() => new Promise<MediaStream>(resolve => { deliver = resolve; }));
    const close = vi.fn(async () => undefined);
    const context = () => ({ state: 'running', resume: async () => undefined, close }) as unknown as AudioContext;
    const closed = vi.fn();
    const graph = createPitchGraph(closed, { microphone, context });
    document.body.append(graph.element);
    // Some DOM test environments do not implement the native modal methods.
    if (!graph.element.showModal) graph.element.showModal = () => { graph.element.open = true; };
    if (!graph.element.close) graph.element.close = () => { graph.element.open = false; };
    try {
      expect(microphone).not.toHaveBeenCalled();
      graph.open();
      expect(graph.isOpen()).toBe(true);
      expect(microphone).toHaveBeenCalledTimes(1);
      expect(graph.element.querySelector('.graph-vocal')?.textContent).toBe('Frequência vocal');
      expect(graph.element.querySelector('.graph-green-band')).not.toBeNull();
      expect(graph.element.querySelector('.graph-setpoint')).not.toBeNull();
      const note = graph.element.querySelector('select')!;
      expect(note.options[0]!.textContent).toBe('Dó');
      note.value = '9';
      note.dispatchEvent(new Event('change'));
      expect(graph.element.querySelector('.pitch-graph-target')?.textContent).toBe('440,0 Hz');
      graph.close();
      deliver({ getTracks: () => [{ stop }] } as unknown as MediaStream);
      await Promise.resolve();
      expect(stop).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
      expect(closed).toHaveBeenCalledTimes(1);
    } finally {
      graph.close();
      graph.element.remove();
      vi.useRealTimers();
    }
  });
  it('offers both play modes even without mic permission and stops when the target changes', async () => {
    vi.useFakeTimers();
    setLocale('pt');
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    const voices: Array<{ frequency: { value: number }; type: string; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn>; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; onended: (() => void) | null }> = [];
    const context = {
      state: 'running', currentTime: 5, destination: {},
      resume: vi.fn(async () => undefined), close: vi.fn(async () => undefined),
      createOscillator: () => {
        const os = { frequency: { value: 0 }, type: '', connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(), onended: null };
        voices.push(os); return os;
      },
      createGain: () => ({ connect: vi.fn(), disconnect: vi.fn(), gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() } }),
    };
    const graph = createPitchGraph(() => undefined, {
      microphone: async () => { throw new DOMException('Denied', 'NotAllowedError'); },
      context: () => context as unknown as AudioContext,
    });
    document.body.append(graph.element);
    if (!graph.element.showModal) graph.element.showModal = () => { graph.element.open = true; };
    if (!graph.element.close) graph.element.close = () => { graph.element.open = false; };
    try {
      graph.open();
      await vi.advanceTimersByTimeAsync(1600);
      const short = graph.element.querySelector<HTMLButtonElement>('.graph-play-short')!;
      const continuous = graph.element.querySelector<HTMLButtonElement>('.graph-play-continuous')!;
      short.click();
      await vi.advanceTimersByTimeAsync(0);
      expect(short.getAttribute('aria-pressed')).toBe('true');
      expect(voices[0]!.stop).toHaveBeenCalledWith(7);
      voices[0]!.onended!();
      expect(short.getAttribute('aria-pressed')).toBe('false');
      continuous.click();
      await vi.advanceTimersByTimeAsync(0);
      expect(continuous.getAttribute('aria-pressed')).toBe('true');
      expect(voices[1]!.stop).not.toHaveBeenCalled();
      const note = graph.element.querySelector('select')!;
      note.value = '9'; note.dispatchEvent(new Event('change'));
      expect(continuous.getAttribute('aria-pressed')).toBe('false');
      expect(voices[1]!.stop).toHaveBeenCalled();
      continuous.click();
      await vi.advanceTimersByTimeAsync(0);
      expect(voices[2]!.frequency.value).toBe(440);
      continuous.click();
      expect(voices[2]!.stop).toHaveBeenCalled();
    } finally {
      graph.close();
      graph.element.remove();
      vi.useRealTimers();
    }
  });

  it('opens a direct link at the chosen note without requesting microphone permission', () => {
    setLocale('pt');
    const microphone = vi.fn();
    const graph = createPitchGraph(() => undefined, {microphone,context:vi.fn()});
    document.body.append(graph.element);
    if (!graph.element.showModal) graph.element.showModal = () => { graph.element.open = true; };
    if (!graph.element.close) graph.element.close = () => { graph.element.open = false; };
    try {
      graph.open(false,{note:9,octave:3});
      expect(graph.element.querySelector('.pitch-graph-target')?.textContent).toBe('220,0 Hz');
      expect(microphone).not.toHaveBeenCalled();
    } finally { graph.close(); graph.element.remove(); }
  });

});
