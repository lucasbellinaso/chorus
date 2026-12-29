import { afterEach, describe, expect, it, vi } from 'vitest';
import { CaptureRouteGate, CAPTURE_ROUTE_SETTLE_MS } from '../src/audio/capture-route';

afterEach(() => vi.useRealTimers());

describe('microphone route readiness', () => {
  it('does not delay playback if the tuner has not been activated', async () => {
    vi.useFakeTimers();
    await new CaptureRouteGate().ready();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('holds for 1.5 s after microphone permission resolves, only once', async () => {
    expect(CAPTURE_ROUTE_SETTLE_MS).toBe(1500);
    vi.useFakeTimers();
    const gate = new CaptureRouteGate();
    gate.update('requesting');
    const ready = vi.fn();
    const start = gate.ready().then(ready);
    await vi.advanceTimersByTimeAsync(4000);
    expect(ready).not.toHaveBeenCalled();
    expect(gate.inUse).toBe(true);
    gate.update('active');
    await vi.advanceTimersByTimeAsync(CAPTURE_ROUTE_SETTLE_MS - 1);
    expect(ready).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await start;
    expect(ready).toHaveBeenCalledOnce();
    await gate.ready();
    expect(vi.getTimerCount()).toBe(0);
  });
  it.each(['off', 'denied', 'unavailable'] as const)('does not hang if microphone activation ends in %s', async state => {
    vi.useFakeTimers();
    const gate = new CaptureRouteGate();
    gate.update('requesting');
    const ready = vi.fn();
    const start = gate.ready().then(ready);
    gate.update(state);
    expect(gate.inUse).toBe(false);
    await vi.advanceTimersByTimeAsync(CAPTURE_ROUTE_SETTLE_MS);
    await start;
    expect(ready).toHaveBeenCalledOnce();
  });
  it('also holds after closing an active mic; reopening restarts readiness', async () => {
    vi.useFakeTimers();
    const gate = new CaptureRouteGate();
    gate.update('requesting');
    gate.update('active');
    await vi.advanceTimersByTimeAsync(CAPTURE_ROUTE_SETTLE_MS);
    gate.update('off');
    const ready = vi.fn();
    const wait = gate.ready().then(ready);
    await vi.advanceTimersByTimeAsync(200);
    gate.update('requesting');
    await vi.advanceTimersByTimeAsync(1000);
    expect(ready).not.toHaveBeenCalled();
    gate.update('active');
    await vi.advanceTimersByTimeAsync(CAPTURE_ROUTE_SETTLE_MS);
    await wait;
    expect(ready).toHaveBeenCalledOnce();
  });
});
