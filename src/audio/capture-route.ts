import type { CaptureState } from '../tuner/capture';

/** Mobile input/output route settling margin, increased from 650 ms after the maintainer still observed one missing first note.
 * Only incurred when the microphone actually opens or closes, not on each
 * Play. The exact device/OS latency still needs acoustic validation. */
export const CAPTURE_ROUTE_SETTLE_MS = 1500;

/** getUserMedia may leave the permission prompt pending indefinitely.
 * Wait for activation, denial or explicit cancellation, then a route
 * settling period. No extra microphone request, timer or polling per frame. */
export class CaptureRouteGate {
  private state: CaptureState = 'off';
  private until = 0;
  private listeners = new Set<() => void>();

  get inUse(): boolean {
    return this.state === 'requesting' || this.state === 'active';
  }

  update(state: CaptureState): void {
    if (state === this.state) return;
    const wasInUse = this.inUse;
    this.state = state;
    if (state !== 'requesting' && (wasInUse || state === 'active')) {
      this.until = performance.now() + CAPTURE_ROUTE_SETTLE_MS;
    }
    for (const wake of [...this.listeners]) wake();
  }

  async ready(): Promise<void> {
    for (;;) {
      const pending = this.state === 'requesting';
      const remaining = this.until - performance.now();
      if (!pending && remaining <= 0) return;
      await new Promise<void>(resolve => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const wake = () => {
          this.listeners.delete(wake);
          clearTimeout(timer);
          resolve();
        };
        this.listeners.add(wake);
        if (!pending) timer = setTimeout(wake, Math.ceil(remaining));
      });
    }
  }
}
