// An isolated, steady reference for the pitch graph. A sine is the same
// oscillator timbre as the Chorus background-voice synth, without detuning,
// sample loading, finite sample tails or retriggering a sustained note.
export type GraphToneMode = 'short' | 'continuous';
export const GRAPH_TONE_SEC = 2;
const LEVEL = 0.13;
const RAMP_SEC = 0.025;

export class PitchGraphTone {
  private generation = 0;
  private voice?: { oscillator: OscillatorNode; gain: GainNode; context: AudioContext };
  private mode: GraphToneMode | null = null;

  constructor(private readonly context: () => AudioContext,
    private readonly changed: (mode: GraphToneMode | null, failed?: boolean) => void,
    private readonly ready: () => Promise<void> = async () => undefined) {}

  async play(hz: number, mode: GraphToneMode): Promise<void> {
    this.stop();
    const generation = this.generation;
    this.mode = mode;
    this.changed(mode);
    try {
      const context = this.context();
      await context.resume();
      await this.ready();
      if (generation !== this.generation) return;
      if (context.state !== 'running') throw new Error('Audio context not running');
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      this.voice = { oscillator, gain, context };
      oscillator.type = 'sine';
      oscillator.frequency.value = hz;
      oscillator.connect(gain);
      gain.connect(context.destination);
      const start = context.currentTime;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(LEVEL, start + RAMP_SEC);
      oscillator.onended = () => {
        oscillator.disconnect();
        gain.disconnect();
        if (generation !== this.generation) return;
        this.voice = undefined;
        this.mode = null;
        this.changed(null);
      };
      oscillator.start(start);
      if (mode === 'short') {
        const end = start + GRAPH_TONE_SEC;
        gain.gain.setValueAtTime(LEVEL, end - RAMP_SEC);
        gain.gain.linearRampToValueAtTime(0, end);
        oscillator.stop(end);
      }
    } catch {
      if (generation === this.generation) {
        this.stop();
        this.changed(null, true);
      }
    }
  }

  stop(): void {
    ++this.generation;
    const voice = this.voice;
    this.voice = undefined;
    if (voice) {
      const { oscillator, gain, context } = voice;
      // The old voice is disconnected immediately on interruption so note
      // changes, switching modes and closing cannot leave sounds behind.
      gain.disconnect();
      oscillator.disconnect();
      try { oscillator.stop(context.currentTime); } catch { /* already stopped */ }
    }
    if (this.mode !== null) {
      this.mode = null;
      this.changed(null);
    }
  }
}
