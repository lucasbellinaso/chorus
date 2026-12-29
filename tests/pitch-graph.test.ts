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
});
