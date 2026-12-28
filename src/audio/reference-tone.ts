// Isolated, equal-tempered reference tone. No score transport, mixer or
// metronome is started; the oscillator is scheduled on the audio clock.
import { midiHz } from '../tuner/pitch';
import { unlockAudio } from './player';

const DURATION = 0.60;
const ATTACK = 0.012;
const RELEASE = 0.060;
const VOLUME = 0.18;

export class ReferenceTone {
  private context: AudioContext | undefined;
  private oscillator: OscillatorNode | undefined;
  private gain: GainNode | undefined;
  private generation = 0;
  private active = false;

  constructor(private readonly changed: (playing: boolean, outputDelayMs: number) => void,
    private readonly createContext: () => AudioContext | undefined = unlockAudio) {}

  /** Invoke directly in a user's tap. A new note always cancels the old one. */
  play(midi: number): void {
    this.stop();
    if (!Number.isFinite(midi) || midi < 0 || midi > 127) return;
    const generation = this.generation;
    this.active = true;
    this.changed(true, 0);
    try {
      const context = this.context ??= this.createContext();
      if (!context) { this.stop(); return; }
      void context.resume().then(() => {
        if (generation !== this.generation) return;
        const oscillator = this.oscillator = context.createOscillator();
        const gain = this.gain = context.createGain();
        const start = context.currentTime;
        const end = start + DURATION;
        oscillator.type = 'sine';
        oscillator.frequency.value = midiHz(midi);
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(VOLUME, start + ATTACK);
        gain.gain.setValueAtTime(VOLUME, end - RELEASE);
        gain.gain.linearRampToValueAtTime(0, end);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.onended = () => {
          if (generation === this.generation) this.stop();
        };
        oscillator.start(start);
        oscillator.stop(end);
      }).catch(() => { if (generation === this.generation) this.stop(); });
    } catch { this.stop(); }
  }

  stop(): void {
    ++this.generation;
    if (this.oscillator) {
      this.oscillator.onended = null;
      try { this.oscillator.stop(); } catch { /* already ended or not started */ }
      this.oscillator.disconnect();
    }
    this.gain?.disconnect();
    this.oscillator = this.gain = undefined;
    if (this.active) {
      this.active = false;
      const delay = this.context?.outputLatency || this.context?.baseLatency || 0;
      this.changed(false, Math.max(0, delay * 1000));
    }
  }

  close(): void {
    this.stop();
    const context = this.context;
    this.context = undefined;
    if (context && context.state !== 'closed') void context.close().catch(() => undefined);
  }
}
