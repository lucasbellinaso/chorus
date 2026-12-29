// Opt-in microphone analysis. No MediaRecorder, no playback connection,
// no persisted samples, and no network. Dependency injection permits tests
// of permissions and late-arriving streams without actually using a mic.
import { connectEcho, type EchoNode } from '../audio/echo-node';
import { frameSize, type PitchEstimate } from './pitch';
import { BAND_Q, BAND_SECTIONS, OctaveBankDetector, octaveCenters } from './octave-bank';

// Fixed outer band rejects DC and high-frequency noise; three narrow
// parallel paths use bandpass Q (linear, unlike Web Audio low/highpass Q).
export const HIGH_PASS_HZ = 45;
export const LOW_PASS_HZ = 2400;
export const BUTTERWORTH_Q_DB = [0.541196100146197, 1.306562964876377].map(q => 20 * Math.log10(q));

export type CaptureState = 'off' | 'requesting' | 'active' | 'denied' | 'unavailable';
export interface CaptureDeps {
  microphone(): Promise<MediaStream>;
  context(): AudioContext;
  /** False when the player owns this context; only disconnect mic nodes. */
  ownsContext?: boolean;
}
export const browserCaptureDeps: CaptureDeps = {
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
  private echo: EchoNode | undefined;
  get echoAvailable(): boolean { return !!this.echo; }
  calibrateEcho(ms: number): void { this.echo?.calibrate(ms); }
  private source: MediaStreamAudioSourceNode | undefined;
  private analyser: AnalyserNode | undefined;
  private filters: BiquadFilterNode[] = [];
  private bands: Array<{ analyser: AnalyserNode; filters: BiquadFilterNode[]; buffer: Float32Array<ArrayBuffer> }> = [];
  private centers: Array<number | undefined> = [];
  private targetHz: number | undefined;
  private buffer: Float32Array<ArrayBuffer> | undefined;
  private detector = new OctaveBankDetector();
  state: CaptureState = 'off';

  constructor(private readonly changed: (state: CaptureState) => void, private readonly deps = browserCaptureDeps) {}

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
      // Fixed outer band and a broadband analyser for periodicity/energy
      // validation; each octave is processed by its own narrow filter.
      const echo = await connectEcho(context, source);
      if (generation !== this.version) { echo?.dispose(); return; }
      this.echo = echo;
      let previous: AudioNode = echo?.node ?? source;
      for (const type of ['highpass', 'lowpass'] as const) {
        for (const q of BUTTERWORTH_Q_DB) {
          const filter = context.createBiquadFilter();
          this.filters.push(filter);
          filter.type = type;
          filter.Q.value = q;
          filter.frequency.value = type === 'highpass' ? HIGH_PASS_HZ : Math.min(LOW_PASS_HZ, context.sampleRate * 0.45);
          previous.connect(filter);
          previous = filter;
        }
      }
      // If a worklet processor fails after setup, restore the original path.
      if (echo) echo.node.addEventListener('processorerror', () => {
        if (generation !== this.version || this.echo !== echo) return;
        echo.dispose();
        this.echo = undefined;
        const first = this.filters[0];
        if (first) source.connect(first);
      }, { once: true });
      previous.connect(analyser);
      this.analyser = analyser;
      this.buffer = new Float32Array(analyser.fftSize);
      for (let band = 0; band < 3; band++) {
        const analyser = context.createAnalyser();
        analyser.fftSize = frameSize(context.sampleRate);
        const branch = { analyser, filters: [] as BiquadFilterNode[], buffer: new Float32Array(analyser.fftSize) };
        this.bands.push(branch);
        let input = previous;
        for (let section = 0; section < BAND_SECTIONS; section++) {
          const filter = context.createBiquadFilter();
          branch.filters.push(filter);
          filter.type = 'bandpass';
          filter.Q.value = BAND_Q;
          input.connect(filter);
          input = filter;
        }
        input.connect(analyser);
      }
      this.updatePassband();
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
    this.detector = new OctaveBankDetector();
  }

  private updatePassband(): void {
    if (!this.context) return;
    this.centers = octaveCenters(this.targetHz, this.context.sampleRate);
    for (let i = 0; i < this.bands.length; i++) {
      const center = this.centers[i] ?? Math.min(440, this.context.sampleRate * 0.45);
      for (const filter of this.bands[i]!.filters) filter.frequency.value = center;
    }
  }

  /** Length of the actual analysis window; use it to avoid stale targets. */
  get windowMs(): number {
    return this.context && this.buffer ? this.buffer.length / this.context.sampleRate * 1000 : 100;
  }

  sample(): PitchEstimate | null {
    if (this.state !== 'active' || this.context?.state !== 'running' || !this.analyser || !this.buffer) return null;
    this.analyser.getFloatTimeDomainData(this.buffer);
    const buffers = this.bands.map(band => { band.analyser.getFloatTimeDomainData(band.buffer); return band.buffer; });
    return this.detector.estimate(this.buffer, buffers, this.centers, this.context.sampleRate);
  }

  stop(): void {
    ++this.version;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.echo?.dispose();
    this.echo = undefined;
    this.source?.disconnect();
    this.filters.forEach(filter => filter.disconnect());
    this.filters = [];
    this.analyser?.disconnect();
    for (const band of this.bands) {
      band.filters.forEach(filter => filter.disconnect());
      band.analyser.disconnect();
    }
    this.bands = [];
    this.centers = [];
    if (this.deps.ownsContext !== false && this.context && this.context.state !== 'closed') void this.context.close().catch(() => undefined);
    this.stream = this.source = this.analyser = undefined;
    this.context = undefined;
    this.buffer = undefined;
    this.detector = new OctaveBankDetector();
    if (this.state !== 'off') this.status('off');
  }
}
