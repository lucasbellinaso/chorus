// Opt-in microphone analysis. No MediaRecorder, no playback connection,
// no persisted samples, and no network. Dependency injection permits tests
// of permissions and late-arriving streams without actually using a mic.
import { frameSize, PitchDetector, type PitchEstimate } from './pitch';

// Broad, target-independent vocal passband. Low/high-pass Q in Web Audio
// is in dB: 20 log10(1/sqrt(2)) sets a second-order Butterworth response.
export const HIGH_PASS_HZ = 45;
export const LOW_PASS_HZ = 2400;
export const BUTTERWORTH_Q_DB = 20 * Math.log10(Math.SQRT1_2);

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
  private highPass: BiquadFilterNode | undefined;
  private lowPass: BiquadFilterNode | undefined;
  private buffer: Float32Array<ArrayBuffer> | undefined;
  private detector = new PitchDetector();
  state: CaptureState = 'off';

  constructor(private readonly changed: (state: CaptureState) => void, private readonly deps = browserDeps) {}

  private status(next: CaptureState): void {
    this.state = next;
    this.changed(next);
  }

  /** Call only from an explicit tuner setting or playback gesture; never on link load. */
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
      const highPass = context.createBiquadFilter();
      this.highPass = highPass;
      highPass.type = 'highpass';
      highPass.frequency.value = HIGH_PASS_HZ;
      highPass.Q.value = BUTTERWORTH_Q_DB;
      const lowPass = context.createBiquadFilter();
      this.lowPass = lowPass;
      lowPass.type = 'lowpass';
      lowPass.frequency.value = Math.min(LOW_PASS_HZ, context.sampleRate * 0.45);
      lowPass.Q.value = BUTTERWORTH_Q_DB;
      // No target-centred filter: an incorrect fundamental (including an
      // octave error) must remain audible to the estimator. No speakers.
      source.connect(highPass);
      highPass.connect(lowPass);
      lowPass.connect(analyser);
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
    this.highPass?.disconnect();
    this.lowPass?.disconnect();
    this.analyser?.disconnect();
    if (this.context && this.context.state !== 'closed') void this.context.close().catch(() => undefined);
    this.stream = this.source = this.highPass = this.lowPass = this.analyser = undefined;
    this.context = undefined;
    this.buffer = undefined;
    this.detector = new PitchDetector();
    if (this.state !== 'off') this.status('off');
  }
}
