// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLAY_SAMPLE_BUDGET_MS, waitAtMost } from '../src/audio/prepare';
import { clearSampleDownloads, decodeSample, prefetchSamples } from '../src/audio/samples';

afterEach(() => { clearSampleDownloads(); vi.useRealTimers(); });

describe('responsive audio startup', () => {
  it('does not wait for the budget if the sounds are ready', async () => {
    vi.useFakeTimers();
    await waitAtMost(Promise.resolve(), PLAY_SAMPLE_BUDGET_MS);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('returns at the bounded preparation deadline even with stalled downloads, letting preparation finish later', async () => {
    vi.useFakeTimers();
    let finish!: () => void;
    const work = new Promise<void>(resolve => { finish = resolve; });
    const returned = vi.fn();
    const ready = waitAtMost(work, PLAY_SAMPLE_BUDGET_MS).then(returned);
    await vi.advanceTimersByTimeAsync(PLAY_SAMPLE_BUDGET_MS - 1);
    expect(returned).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await ready;
    expect(returned).toHaveBeenCalledOnce();
    finish();
    await work;
    expect(vi.getTimerCount()).toBe(0);
  });
  it('clears the timer on error and handles a late rejection', async () => {
    vi.useFakeTimers();
    await expect(waitAtMost(Promise.reject(new Error('decode')), 200)).rejects.toThrow('decode');
    expect(vi.getTimerCount()).toBe(0);
    let reject!: (error: Error) => void;
    const ready = waitAtMost(new Promise((_, fail) => { reject = fail; }), 200);
    await vi.advanceTimersByTimeAsync(200);
    await ready;
    reject(new Error('late'));
    await Promise.resolve();
  });
  it('reuses decoded audio between score prefetch and playback', async () => {
    const file = 'samples/clarinet/A4.mp3';
    const buffer = { sampleRate: 44100 } as AudioBuffer;
    const offline = vi.fn(async () => buffer);
    const live = vi.fn(async () => ({ sampleRate: 48000 } as AudioBuffer));
    const fetcher = vi.fn(async () => new Response(new Uint8Array([1, 2, 3])));
    const prefetch = prefetchSamples([file], undefined, fetcher, offline);
    const playback = decodeSample(file, live, fetcher);
    await prefetch;
    expect(await playback).toBe(buffer);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(offline).toHaveBeenCalledOnce();
    expect(live).not.toHaveBeenCalled();
  });
  it('can retry failed offline decoding with the live context using the same downloaded bytes', async () => {
    const file = 'samples/choir/A4.mp3';
    const fetcher = vi.fn(async () => new Response(new Uint8Array([1, 2, 3])));
    const offline = vi.fn(async () => { throw Error('unsupported'); });
    const buffer = { sampleRate: 48000 } as AudioBuffer;
    await prefetchSamples([file], undefined, fetcher, offline);
    expect(await decodeSample(file, async () => buffer, fetcher)).toBe(buffer);
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
