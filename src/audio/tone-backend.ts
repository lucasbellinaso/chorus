// Tone.js implementation of AudioBackend. Tone.js is loaded only when the
// user first presses play, so opening a score does not download audio code.
// Sound: a synthesized tone per part, made in the browser (no samples to
// download or license). Voices chosen for rehearsal switch to a bright piano
// sound and the others to a soft background tone (see audio/timbre.ts).
import type { Part } from '../model/score';
import { AudioBlockedError, type AudioBackend, type ClickLike, type VoiceLike } from './player';
import type { Timbre } from './timbre';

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
      const channel = new Tone.Channel({ volume: 0, pan: 0 }).toDestination();
      const sound = voiceSound(part);
      const filter = new Tone.Filter({ frequency: sound.cutoff, type: 'lowpass', rolloff: -12 });
      const synth = new Tone.PolySynth(Tone.Synth, { oscillator: sound.oscillator, envelope: sound.envelope, volume: sound.volume });
      synth.maxPolyphony = part.kind === 'instrument' ? 16 : 8;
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
        setTimbre(timbre) {
          const next = voiceSound(part, timbre);
          synth.releaseAll();
          synth.set({ oscillator: next.oscillator, envelope: next.envelope, volume: next.volume } as never);
          filter.frequency.rampTo(next.cutoff, 0.05);
        },
        setPan(pan) {
          channel.pan.rampTo(pan, 0.05);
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

/**
 * Synthesized sound per part. Voices: a soft, sustained tone; while some
 * voices are chosen, a bright piano for them ("lead": quick attack, slow
 * decay, brighter and louder than an accompanying piano) and a soft round
 * tone for the others ("background"). Instruments,
 * by family: piano (quick attack, decaying), organ (steady), strings (slow
 * attack, bowed), anything else a neutral tone. Approximations, not samples.
 */
export function voiceSound(part: Part, timbre: Timbre = 'normal'): {
  oscillator: { type: 'fattriangle' | 'triangle' | 'sine' | 'square' | 'sawtooth' | 'fatsawtooth'; count?: number; spread?: number };
  envelope: { attack: number; decay: number; sustain: number; release: number };
  cutoff: number;
  volume: number;
} {
  if (part.kind === 'instrument') {
    switch (part.family) {
      case 'piano':
        return { oscillator: { type: 'triangle' }, envelope: { attack: 0.004, decay: 1.1, sustain: 0.12, release: 0.6 }, cutoff: 3200, volume: -12 };
      case 'organ':
        return { oscillator: { type: 'square' }, envelope: { attack: 0.02, decay: 0.05, sustain: 1, release: 0.08 }, cutoff: 1600, volume: -20 };
      case 'strings':
        return { oscillator: { type: 'fatsawtooth', count: 3, spread: 12 }, envelope: { attack: 0.18, decay: 0.2, sustain: 0.9, release: 0.35 }, cutoff: 2200, volume: -20 };
      default:
        return { oscillator: { type: 'sine' }, envelope: { attack: 0.03, decay: 0.3, sustain: 0.7, release: 0.3 }, cutoff: 2500, volume: -12 };
    }
  }
  if (timbre === 'lead') {
    return { oscillator: { type: 'fattriangle', count: 2, spread: 6 }, envelope: { attack: 0.003, decay: 1.4, sustain: 0.3, release: 0.45 }, cutoff: 5500, volume: -5 };
  }
  if (timbre === 'background') {
    return { oscillator: { type: 'sine' }, envelope: { attack: 0.12, decay: 0.2, sustain: 0.8, release: 0.3 }, cutoff: 1100, volume: -13 };
  }
  return { oscillator: { type: 'fattriangle', count: 2, spread: 10 }, envelope: { attack: 0.06, decay: 0.15, sustain: 0.85, release: 0.25 }, cutoff: part.voiceRole === 'B' ? 1200 : 1800, volume: -10 };
}
