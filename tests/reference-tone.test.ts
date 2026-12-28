import { describe, expect, it, vi } from 'vitest';
import { ReferenceTone } from '../src/audio/reference-tone';
import type { AuditionNote } from '../src/audio/player';

const note: AuditionNote = { partId: 'S', eventId: 'n1', midi: 69, startMs: 0 };
function fakePlayer() {
  let finished: ((latency: number) => void) | undefined;
  const player = {
    audition: vi.fn(async (_note: AuditionNote, callback: (latency: number) => void) => { finished = callback; }),
    stopAudition: vi.fn(() => { finished?.(40); return 40; }),
  };
  return { player, finish: () => finished?.(40) };
}
describe('paused note reference controller', () => {
  it('delegates to the shared player and waits for its audio tail', async () => {
    const f = fakePlayer(), changed = vi.fn();
    const reference = new ReferenceTone(changed);
    reference.play(note, async () => f.player);
    expect(changed).toHaveBeenLastCalledWith(true, 0);
    await Promise.resolve();
    expect(f.player.audition).toHaveBeenCalledWith(note, expect.any(Function));
    f.finish();
    expect(changed).toHaveBeenLastCalledWith(false, 40);
  });
  it('rapid taps cancel pending and sounding references without overlapping', async () => {
    const f = fakePlayer(), changed = vi.fn();
    const reference = new ReferenceTone(changed);
    reference.play(note, async () => f.player);
    reference.play({ ...note, midi: 57 }, async () => f.player);
    await Promise.resolve();
    expect(f.player.audition).toHaveBeenCalledTimes(1);
    expect(f.player.audition).toHaveBeenLastCalledWith({ ...note, midi: 57 }, expect.any(Function));
    reference.play({ ...note, midi: 72 }, async () => f.player);
    await Promise.resolve();
    expect(f.player.stopAudition).toHaveBeenCalledOnce();
    expect(f.player.audition).toHaveBeenCalledTimes(2);
    reference.close();
    expect(f.player.stopAudition).toHaveBeenCalledTimes(2);
    expect(changed).toHaveBeenLastCalledWith(false, 40);
  });
});
