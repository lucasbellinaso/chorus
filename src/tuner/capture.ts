// Opt-in microphone analysis. No MediaRecorder, no playback connection,
// no persisted samples, and no network. Dependency injection permits tests
// of permissions and late-arriving streams without actually using a mic.
import { frameSize, PitchDetector, type PitchEstimate } from './pitch';

// Broad limits of the vocal passband. Each adaptive edge uses two
// second-order sections with fourth-order Butterworth pole Q values.
// Web Audio low/high-pass Q is expressed in dB.
export const HIGH_PASS_HZ = 45;
export const LOW_PASS_HZ = 2400;
export const BUTTERWORTH_Q_DB = [0.541196100146197, 1.306562964876377].map(q => 20 * Math.log10(q));
const EDGE_MARGIN = 2 ** (1 / 12); // one semitone beyond either octave
export function tunerPassband(targetHz: number | undefined, sampleRate: number): { low: number; high: number } {
  const ceiling = Math.min(LOW_PASS_HZ, sampleRate * 0.45);
  if (targetHz === undefined || !Number.isFinite(targetHz) || targetHz <= 0) return { low: HIGH_PASS_HZ, high: ceiling };
  const low = Math.max(HIGH_PASS_HZ, targetHz / (2 * EDGE_MARGIN));
  const high = Math.min(ceiling, targetHz * 2 * EDGE_MARGIN);
  return low < high ? { low, high } : { low: HIGH_PASS_HZ, high: ceiling };
}

export type CaptureState = 'off' | 'requesting' | 'active' | 'denied' | 'unavailable';
export interface CaptureDeps {
  microphone(): Promise<MediaStream>;
  context(): AudioContext;
}
const browserDeps: CaptureDeps = {
  microphone: () => navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: false, autoGainControl: false },
    video: false,
  }),
  context: () => new AudioContext(),
};

export class TunerCapture {
  private version = 0;
  private context: AudioContext | undefined;
  private stream: MediaStream | undefined;
  private source: MediaStreamAudioSourceNode | undefined;
  private analyser: AnalyserNode | undefined;
  private filters: BiquadFilterNode[] = [];
  private targetHz: number | undefined;
  private buffer: Float32Array<ArrayBuffer> | undefined;
  private detector = new PitchDetector();
  state: CaptureState = 'off';

  constructor(private readonly changed: (state: CaptureState) => void, private readonly deps = browserDeps) {}

  private status(next: CaptureState): void {
    this.state = next;
    this.changed(next);
  }

  /** Call only from an explicit tuner setting, note tap or playback gesture; never on link load. */
  async start(): Promise<void> {
    if (this.state === 'requesting' || this.state === 'active') return;
    this.stop();
    const generation = this.version;
    this.status('requesting');
    try {
      const context = this.deps.context();
      this.context = context;
      // Both operations start inside the gesture. Attach a handler to a late
      // stream even if resume() rejects or the panel was closed meanwhile.
      const ready = context.resume();
      void ready.catch(() => undefined); // also handled if microphone() throws synchronously
      const streamReady = this.deps.microphone().then((stream) => {
        if (generation !== this.version) {
          stream.getTracks().forEach((track) => track.stop());
          return undefined;
        }
        this.stream = stream;
        return stream;
      });
      const [, stream] = await Promise.all([ready, streamReady]);
      if (generation !== this.version || !stream) return;
      const analyser = context.createAnalyser();
      analyser.fftSize = frameSize(context.sampleRate);
      const source = context.createMediaStreamSource(stream);
      this.source = source;
      // Four poles on each edge; the target band spans one octave on
      // either side plus margin. The YIN estimator still measures freely
      // inside that band (no snapping to the reference). No speakers.
      let previous: AudioNode = source;
      for (const type of ['highpass', 'lowpass'] as const) {
        for (const q of BUTTERWORTH_Q_DB) {
          const filter = context.createBiquadFilter();
          this.filters.push(filter);
          filter.type = type;
          filter.Q.value = q;
          previous.connect(filter);
          previous = filter;
        }
      }
      this.updatePassband();
      previous.connect(analyser);
      this.analyser = analyser;
      this.buffer = new Float32Array(analyser.fftSize);
      for (const track of stream.getTracks()) {
        track.addEventListener('ended', () => {
          if (generation === this.version) {
            this.stop();
            this.status('unavailable');
          }
        }, { once: true });
      }
      this.status('active');
    } catch (error) {
      if (generation !== this.version) return;
      this.stop();
      const name = error instanceof Error ? error.name : '';
      this.status(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable');
    }
  }

  setTargetHz(hz: number | undefined): void {
    if (this.targetHz === hz) return;
    this.targetHz = hz;
    this.updatePassband();
    this.detector = new PitchDetector();
  }

  private updatePassband(): void {
    if (!this.context) return;
    const { low, high } = tunerPassband(this.targetHz, this.context.sampleRate);
    for (const filter of this.filters) filter.frequency.value = filter.type === 'highpass' ? low : high;
  }

  /** Length of the actual analysis window; use it to avoid stale targets. */
  get windowMs(): number {
    return this.context && this.buffer ? this.buffer.length / this.context.sampleRate * 1000 : 100;
  }

  sample(): PitchEstimate | null {
    if (this.state !== 'active' || this.context?.state !== 'running' || !this.analyser || !this.buffer) return null;
    this.analyser.getFloatTimeDomainData(this.buffer);
    return this.detector.estimate(this.buffer, this.context.sampleRate);
  }

  stop(): void {
    ++this.version;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.source?.disconnect();
    this.filters.forEach(filter => filter.disconnect());
    this.filters = [];
    this.analyser?.disconnect();
    if (this.context && this.context.state !== 'closed') void this.context.close().catch(() => undefined);
    this.stream = this.source = this.analyser = undefined;
    this.context = undefined;
    this.buffer = undefined;
    this.detector = new PitchDetector();
    if (this.state !== 'off') this.status('off');
  }
}
