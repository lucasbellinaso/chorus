import { describe, expect, it, vi } from 'vitest';
import { ReferenceTone } from '../src/audio/reference-tone';

function mockAudio() {
  const nodes: Array<{ frequency: { value: number }; type: string; onended: (() => void) | null; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn>; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }> = [];
  const context = {
    state: 'running', currentTime: 2, outputLatency: 0.04, destination: {},
    resume: vi.fn(async () => undefined), close: vi.fn(async () => undefined),
    createOscillator: vi.fn(() => {
      const node = { frequency: { value: 0 }, type: '', onended: null, connect: vi.fn(),
        disconnect: vi.fn(), start: vi.fn(), stop: vi.fn() };
      nodes.push(node);
      return node;
    }),
    createGain: vi.fn(() => ({ gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() })),
  };
  return { context, nodes, create: vi.fn(() => context as unknown as AudioContext) };
}
describe('paused note reference tone', () => {
  it('schedules a single 600 ms reference at sounding pitch and reports the end', async () => {
    const f = mockAudio(), changed = vi.fn();
    const reference = new ReferenceTone(changed, f.create);
    reference.play(69);
    expect(changed).toHaveBeenLastCalledWith(true, 0);
    await Promise.resolve();
    expect(f.nodes).toHaveLength(1);
    const node = f.nodes[0]!;
    expect(node.frequency.value).toBe(440);
    expect(node.start).toHaveBeenCalledWith(2);
    expect(node.stop).toHaveBeenCalledWith(2.6);
    node.onended?.();
    expect(changed).toHaveBeenLastCalledWith(false, 40);
    expect(node.disconnect).toHaveBeenCalledOnce();
    reference.close();
    expect(f.context.close).toHaveBeenCalledOnce();
  });
  it('rapid taps cancel pending and sounding notes instead of overlapping them', async () => {
    const f = mockAudio(), changed = vi.fn();
    const reference = new ReferenceTone(changed, f.create);
    reference.play(69);
    reference.play(57);
    await Promise.resolve();
    expect(f.nodes).toHaveLength(1);
    expect(f.nodes[0]!.frequency.value).toBe(220);
    reference.play(72);
    await Promise.resolve();
    expect(f.nodes[0]!.disconnect).toHaveBeenCalledOnce();
    expect(f.nodes[1]!.frequency.value).toBeCloseTo(523.251, 2);
    reference.close();
    expect(f.nodes[1]!.disconnect).toHaveBeenCalledOnce();
    expect(changed).toHaveBeenLastCalledWith(false, 40);
  });
});
