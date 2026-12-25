// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearSampleDownloads, fetchSample, prefetchSamples, sampleFilesFor } from '../src/audio/samples';
import type { Part } from '../src/model/score';
import { LoadingTracker, loadingBar } from '../src/ui/loading-bar';
import { retryImport } from '../src/ui/retry-import';

describe('loading bar', () => {
  it('shows the share of the work done, by weight, and empties when all of it is over', () => {
    const tracker = new LoadingTracker();
    const seen: Array<number | null> = [];
    tracker.onChange((f) => seen.push(f));
    expect(tracker.fraction).toBeNull();
    const score = tracker.start(3);
    score.progress(0.5);
    expect(tracker.fraction).toBeCloseTo(0.5);
    const sounds = tracker.start(1); // more work: the bar holds instead of going back
    expect(tracker.fraction).toBeCloseTo(0.5);
    score.done();
    expect(tracker.fraction).toBeCloseTo(0.75);
    sounds.progress(0.5);
    expect(tracker.fraction).toBeCloseTo(0.875);
    sounds.done();
    sounds.done(); // twice is harmless
    expect(tracker.active).toBe(false);
    expect(seen.at(-1)).toBeNull();
    const next = tracker.start();
    expect(tracker.fraction).toBe(0); // a new round starts from empty
    next.done();
  });

  it('ends a tracked task even when its work fails', async () => {
    const tracker = new LoadingTracker();
    await expect(tracker.track(async () => Promise.reject(new Error('no')))).rejects.toThrow('no');
    expect(tracker.active).toBe(false);
  });

  it('draws a progress bar that appears with the work and fills up before hiding', () => {
    vi.useFakeTimers();
    const tracker = new LoadingTracker();
    const bar = loadingBar(tracker, () => 'Carregando');
    expect(bar.hidden).toBe(true);
    const task = tracker.start();
    expect(bar.hidden).toBe(false);
    expect(bar.getAttribute('role')).toBe('progressbar');
    expect(bar.getAttribute('aria-label')).toBe('Carregando');
    task.progress(0.5);
    expect(bar.getAttribute('aria-valuenow')).toBe('52');
    task.done();
    expect(bar.getAttribute('aria-valuenow')).toBe('100');
    vi.advanceTimersByTime(600);
    expect(bar.hidden).toBe(true);
    vi.useRealTimers();
  });
});

describe('instrument sounds fetched early', () => {
  afterEach(() => clearSampleDownloads());
  const strings: Part = { id: 'c', name: 'Cifras', abbreviation: '', voiceRole: 'other', kind: 'instrument', family: 'strings' };

  it('downloads each file once, shared by whoever asks first', async () => {
    const fetcher = vi.fn(async () => new Response(new Uint8Array([1, 2, 3])));
    const [a, b] = await Promise.all([fetchSample('samples/strings/C3.mp3', fetcher), fetchSample('samples/strings/C3.mp3', fetcher)]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(new Uint8Array(a)).toEqual(new Uint8Array([1, 2, 3]));
    expect(b).toBe(a);
  });

  it('tries a failed file again on the next ask, and reports progress without failing', async () => {
    let calls = 0;
    const fetcher = vi.fn(async () => (++calls === 1 ? new Response('', { status: 503 }) : new Response(new Uint8Array([9]))));
    const files = sampleFilesFor([strings], 48, 52).map((f) => f.file);
    expect(files.every((f) => f.startsWith('samples/strings/'))).toBe(true);
    const progress: Array<[number, number]> = [];
    await prefetchSamples(files, (done, total) => progress.push([done, total]), fetcher);
    expect(progress[0]).toEqual([0, files.length]);
    expect(progress.at(-1)).toEqual([files.length, files.length]);
    await fetchSample(files[0]!, fetcher); // the one that failed comes now
    expect(fetcher).toHaveBeenCalledTimes(files.length + 1);
  });
});

describe('parts of the app loaded when needed', () => {
  it('tries a failed download again before giving up', async () => {
    let calls = 0;
    const load = vi.fn(async () => {
      if (++calls < 3) throw new Error('Failed to fetch dynamically imported module');
      return 'ok';
    });
    await expect(retryImport(load, 3, 1)).resolves.toBe('ok');
    await expect(retryImport(async () => Promise.reject(new Error('gone')), 2, 1)).rejects.toThrow('gone');
  });
});
