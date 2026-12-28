import { describe, expect, it } from 'vitest';
import { isAppleTouch, silentWav, setCaptureAudioSession } from '../src/audio/ios-audio';

describe('iPhone sound', () => {
  it('tells iPhones and iPads apart from other devices', () => {
    expect(isAppleTouch({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5 })).toBe(true);
    expect(isAppleTouch({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 })).toBe(true);
    expect(isAppleTouch({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 0 })).toBe(false);
    expect(isAppleTouch({ userAgent: 'Mozilla/5.0 (Linux; Android 14)', platform: 'Linux armv8l', maxTouchPoints: 5 })).toBe(false);
  });

  it('uses a duplex audio session without repeatedly changing the hardware route', () => {
    let mode = 'auto';
    const changes: string[] = [];
    const nav = { audioSession: { get type() { return mode; }, set type(value) { mode = value; changes.push(value); } } } as Navigator & { audioSession: { type: string } };
    setCaptureAudioSession(true, nav);
    setCaptureAudioSession(true, nav);
    setCaptureAudioSession(false, nav);
    setCaptureAudioSession(false, nav);
    expect(changes).toEqual(['play-and-record', 'playback']);
  });
  it('makes a valid silent WAV', () => {
    const wav = silentWav();
    const text = (a: number, n: number) => String.fromCharCode(...wav.subarray(a, a + n));
    expect(text(0, 4)).toBe('RIFF');
    expect(text(8, 4)).toBe('WAVE');
    expect(wav.length).toBe(844);
    expect(wav.subarray(44).every((b) => b === 128)).toBe(true);
  });
});
