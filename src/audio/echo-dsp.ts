// Feedforward acoustic echo estimator. Learn ONLY during an explicitly
// requested listen-only interval. Never adapt to a singer during measurement.
// Sparse full-rate FIR: ~8–12 ms of impulse response at smartphone rates,
// preceded by a coarse delay search over up to 300 ms. No allocations in process.
export class FeedforwardEcho {
  private readonly x: Float32Array;
  private readonly m: Float32Array;
  private readonly mask: number;
  private readonly step: number;
  private readonly taps = new Float32Array(96);
  private readonly maxDelay: number;
  private readonly searchWindow: number;
  private readonly searchEvery: number;
  private index = 0;
  private samples = 0;
  private nextSearch = 0;
  private delay = -1;
  private remaining = 0;
  private training = false;
  private referenceStarted = false;
  private trained = false;
  private rawEnergy = 0;
  private errorEnergy = 0;

  constructor(private readonly rate: number) {
    this.step = Math.max(1, Math.round(rate / 12000));
    this.maxDelay = Math.round(rate * .30);
    this.searchWindow = Math.round(rate * .075);
    this.searchEvery = Math.round(rate * .08);
    const size = 2 ** Math.ceil(Math.log2(this.maxDelay + this.searchWindow + this.taps.length * this.step + 512));
    this.x = new Float32Array(size);
    this.m = new Float32Array(size);
    this.mask = size - 1;
  }

  calibrate(ms: number): void {
    if (ms <= 0) { this.finish(); return; }
    this.taps.fill(0);
    this.delay = -1;
    this.trained = false;
    this.training = true;
    this.referenceStarted = false;
    this.remaining = Math.round(Math.min(ms, 2000) * this.rate / 1000);
    this.nextSearch = this.samples + this.searchWindow;
    this.rawEnergy = this.errorEnergy = 0;
  }

  private finish(): void {
    if (!this.training) return;
    // Require actual echo reduction before enabling the subtractor. If
    // headphones were used or no coherent reference was detected, bypass.
    this.trained = this.delay >= 0 && this.rawEnergy > 1e-6 && this.errorEnergy < .55 * this.rawEnergy;
    this.training = false;
    this.remaining = 0;
  }

  private findDelay(): void {
    const stride = this.step * 3;
    let micEnergy = 0;
    for (let n = 0; n < this.searchWindow; n += stride) {
      const m = this.m[(this.index - 1 - n) & this.mask]!;
      micEnergy += m*m;
    }
    if (micEnergy < .0001) return;
    let best = .68, bestLag = -1;
    // Correlation is deliberately signed only in magnitude: speaker and mic
    // can have inverted polarity. Near-ties prefer shorter equivalent delay.
    for (let lag = 0; lag <= this.maxDelay; lag += stride) {
      let energy = 0, cross = 0;
      for (let n = 0; n < this.searchWindow; n += stride) {
        const x = this.x[(this.index - 1 - n - lag) & this.mask]!;
        const m = this.m[(this.index - 1 - n) & this.mask]!;
        energy += x*x; cross += x*m;
      }
      if (energy < .0001) continue;
      const coherence = Math.abs(cross) / Math.sqrt(energy * micEnergy);
      if (coherence > best + .003) { best = coherence; bestLag = lag; }
    }
    if (bestLag >= 0) this.delay = Math.max(0, bestLag - 2 * stride);
  }

  process(mic: Float32Array, reference: Float32Array | undefined, out: Float32Array): void {
    let blockRaw = 0, blockError = 0;
    for (let i = 0; i < out.length; i++) {
      const raw = mic[i] ?? 0, x = reference?.[i] ?? 0;
      this.x[this.index] = x;
      this.m[this.index] = raw;
      let estimate = 0;
      if (this.delay >= 0 && (this.training || this.trained)) {
        let energy = 1e-5;
        const start = this.index - this.delay;
        const adapt = this.training && this.samples % this.step === 0;
        for (let j = 0; j < this.taps.length; j++) {
          const v = this.x[(start - j * this.step) & this.mask]!;
          estimate += this.taps[j]! * v;
          if (adapt) energy += v*v;
        }
        if (adapt && energy > .0001) {
          const error = raw - estimate;
          const gain = .25 * error / energy;
          for (let j = 0; j < this.taps.length; j++) {
            const v = this.x[(start - j * this.step) & this.mask]!;
            this.taps[j] = Math.max(-2, Math.min(2, this.taps[j]! + gain * v));
          }
          // Recent training energy, not the large initial transient.
          this.rawEnergy = .997 * this.rawEnergy + .003 * raw*raw;
          this.errorEnergy = .997 * this.errorEnergy + .003 * error*error;
        }
      }
      const residual = raw - estimate;
      out[i] = residual;
      blockRaw += raw*raw;
      blockError += residual*residual;
      this.index = (this.index + 1) & this.mask;
      this.samples++;
      if (this.training && !this.referenceStarted && Math.abs(x) > 0.0005) {
        this.referenceStarted = true;
        this.nextSearch = this.samples + this.searchWindow;
      }
      if (this.training && this.referenceStarted && --this.remaining <= 0) this.finish();
    }
    if (this.training && this.referenceStarted && this.delay < 0 && this.samples >= this.nextSearch) {
      this.findDelay();
      this.nextSearch = this.samples + this.searchEvery;
    }
    // A changed route / headphones may make the stale echo estimate itself
    // audible in the analysis. Never add significant energy to a quiet mic.
    // This conservative bypass also protects against a divergent model.
    if (!this.training && blockRaw < out.length * .006 ** 2 && blockError > 1.6 * blockRaw + 1e-7) {
      for (let i = 0; i < out.length; i++) out[i] = mic[i] ?? 0;
    }
  }
}
