// The thin bar at the top of the screen while something loads: the score
// (reading it, drawing it), the audio engine and the instrument sounds.
// Each piece of work is a task with a weight and its own progress (0 to 1);
// the bar shows how much of the work started since it last emptied is done,
// fills up when the last task ends and then fades away. It never goes back
// while work is running: a task that starts later adds to the total, and the
// bar holds its width until the work catches up.

export interface LoadingTask {
  /** Progress of this task, 0 to 1. */
  progress(fraction: number): void;
  /** The task is over, finished or not. */
  done(): void;
}

export class LoadingTracker {
  private tasks = new Map<number, { weight: number; fraction: number }>();
  private finishedWeight = 0;
  private nextId = 0;
  private shown = 0;
  private listeners = new Set<(fraction: number | null) => void>();

  /** Starts a task; weight is its share of the bar against the others. */
  start(weight = 1): LoadingTask {
    const id = ++this.nextId;
    this.tasks.set(id, { weight, fraction: 0 });
    this.emit();
    let over = false;
    return {
      progress: (fraction) => {
        const task = this.tasks.get(id);
        if (!task || over) return;
        task.fraction = Math.min(1, Math.max(task.fraction, fraction));
        this.emit();
      },
      done: () => {
        if (over) return;
        over = true;
        const task = this.tasks.get(id);
        if (task) this.finishedWeight += task.weight;
        this.tasks.delete(id);
        if (this.tasks.size === 0) this.finishedWeight = 0;
        this.emit();
      },
    };
  }

  /** Runs work as a task, ending it however the work ends. */
  async track<T>(work: (task: LoadingTask) => Promise<T>, weight = 1): Promise<T> {
    const task = this.start(weight);
    try {
      return await work(task);
    } finally {
      task.done();
    }
  }

  get active(): boolean {
    return this.tasks.size > 0;
  }

  /** Share of the work done, 0 to 1, or null when nothing is loading. */
  get fraction(): number | null {
    if (this.tasks.size === 0) return null;
    let total = this.finishedWeight;
    let done = this.finishedWeight;
    for (const task of this.tasks.values()) {
      total += task.weight;
      done += task.weight * task.fraction;
    }
    this.shown = Math.max(this.shown, total ? done / total : 0);
    return this.shown;
  }

  /** Called with the fraction on every change; null once all work is over. */
  onChange(listener: (fraction: number | null) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    const fraction = this.fraction;
    if (fraction === null) this.shown = 0;
    for (const listener of this.listeners) listener(fraction);
  }
}

/** The bar itself: fixed at the top, as wide as the work done. */
export function loadingBar(tracker: LoadingTracker, label: () => string): HTMLElement {
  const bar = document.createElement('div');
  bar.className = 'loading-bar';
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  bar.hidden = true;
  const fill = document.createElement('div');
  fill.className = 'loading-bar-fill';
  bar.append(fill);
  let hideTimer = 0;
  tracker.onChange((fraction) => {
    window.clearTimeout(hideTimer);
    if (fraction === null) {
      // Fill up, then fade.
      fill.style.width = '100%';
      bar.setAttribute('aria-valuenow', '100');
      bar.classList.add('finished');
      hideTimer = window.setTimeout(() => {
        bar.hidden = true;
        bar.classList.remove('finished');
        fill.style.width = '0%';
      }, 500);
      return;
    }
    if (bar.hidden) fill.style.width = '0%';
    bar.hidden = false;
    bar.classList.remove('finished');
    bar.setAttribute('aria-label', label());
    // A sliver from the start, so the bar is seen at once.
    const percent = Math.round(4 + 96 * fraction);
    fill.style.width = `${percent}%`;
    bar.setAttribute('aria-valuenow', String(percent));
  });
  return bar;
}
