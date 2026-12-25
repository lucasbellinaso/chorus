// Tone.js implementation of AudioBackend. Tone.js is loaded only when the
// user first presses play, so opening a score does not download audio code.
// Sound: a soft synthesized voice per part (filtered triangle-like tone with
// a gentle envelope). Sampled choir sounds are a later option.
import type { Part } from '../model/score';
import { AudioBlockedError, type AudioBackend, type ClickLike, type VoiceLike } from './player';

const START_TIMEOUT_MS = 3000;

/**
 * context: an AudioContext created and resumed synchronously inside the
 * user's tap (see unlockAudio). Some in-app browsers (Android WebViews) only
 * let audio start inside the gesture itself, and loading Tone.js first would
 * lose it.
 */
export async function createToneBackend(context?: AudioContext): Promise<AudioBackend> {
  const Tone = await import('tone');
  if (context) Tone.setContext(context);
  const transport = Tone.getTransport();
  const toneContext = Tone.getContext();

  return {
    transport: transport as unknown as AudioBackend['transport'],
    async start() {
      // Tone.start() can wait forever where the browser refuses to start
      // audio; give up after a few seconds and say so instead of hanging.
      let timer = 0;
      const timeout = new Promise<void>((resolve) => {
        timer = window.setTimeout(resolve, START_TIMEOUT_MS);
      });
      await Promise.race([Tone.start(), timeout]);
      window.clearTimeout(timer);
      if (toneContext.state !== 'running') throw new AudioBlockedError();
    },
    createVoice(part: Part): VoiceLike {
      const channel = new Tone.Channel({ volume: 0 }).toDestination();
      const filter = new Tone.Filter({ frequency: part.voiceRole === 'B' ? 1200 : 1800, type: 'lowpass', rolloff: -12 });
      const synth = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'fattriangle', count: 2, spread: 10 },
        envelope: { attack: 0.06, decay: 0.15, sustain: 0.85, release: 0.25 },
        volume: -10,
      });
      synth.maxPolyphony = 8;
      synth.chain(filter, channel);
      return {
        trigger(midi, durationSec, time) {
          const frequency = Tone.Frequency(midi, 'midi').toFrequency();
          // Leave a short gap so repeated notes are heard as separate notes.
          synth.triggerAttackRelease(frequency, Math.max(0.03, durationSec - 0.02), time, 0.8);
        },
        releaseAll() {
          synth.releaseAll();
        },
        setVolumeDb(db) {
          channel.volume.rampTo(db, 0.02);
        },
      };
    },
    createClick(): ClickLike {
      // Short woodblock-like tick: a fast-decaying square wave, higher on the
      // first beat of the measure.
      const channel = new Tone.Channel({ volume: 0 }).toDestination();
      const synth = new Tone.Synth({
        oscillator: { type: 'square' },
        envelope: { attack: 0.001, decay: 0.045, sustain: 0, release: 0.01 },
        volume: -12,
      }).connect(channel);
      return {
        trigger(accent, time) {
          synth.triggerAttackRelease(accent ? 1760 : 1175, 0.03, time, accent ? 1 : 0.6);
        },
        setVolumeDb(db) {
          channel.volume.rampTo(db, 0.02);
        },
        dispose() {
          synth.dispose();
          channel.dispose();
        },
      };
    },
    currentTime() {
      return toneContext.rawContext.currentTime;
    },
    outputLatency() {
      const raw = toneContext.rawContext as unknown as { outputLatency?: number; baseLatency?: number };
      return raw.outputLatency || raw.baseLatency || 0;
    },
    heardTime() {
      const raw = toneContext.rawContext as unknown as AudioContext;
      const fallback = raw.currentTime - (raw.outputLatency || raw.baseLatency || 0);
      const stamp = typeof raw.getOutputTimestamp === 'function' ? raw.getOutputTimestamp() : undefined;
      if (!stamp?.performanceTime || stamp.contextTime === undefined) return fallback;
      // Time leaving the speaker at that stamp, moved on to this instant.
      const heard = stamp.contextTime + (performance.now() - stamp.performanceTime) / 1000;
      return Math.abs(heard - fallback) < 0.5 ? heard : fallback;
    },
    atAudioTime(fn, time) {
      Tone.getDraw().schedule(fn, time);
    },
  };
}
