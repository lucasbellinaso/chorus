// A cold instrument download may finish after Play is pressed. Keep the
// transport stopped until it settles, with a bounded failure fallback.
export const PLAY_SAMPLE_BUDGET_MS = 15000;

/** Wait at most the given time; the original work continues in the background.
 * A rejection before the deadline propagates, and a late rejection is handled
 * by Promise.race. Clear the timer if the work completes early. */
export async function waitAtMost(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([work, new Promise<void>(resolve => { timer = setTimeout(resolve, ms); })]);
  } finally {
    clearTimeout(timer);
  }
}
