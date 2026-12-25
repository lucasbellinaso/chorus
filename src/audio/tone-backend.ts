// Tone.js implementation of AudioBackend. Tone.js is loaded only when the
// user first presses play, so opening a score does not download audio code.
// Sound: a soft synthesized voice per part (filtered triangle-like tone with
// a gentle envelope). Sampled choir sounds are a later option.
import type { Part } from '../model/score';
import type { AudioBackend, VoiceLike } from './player';

export async function createToneBackend(): Promise<AudioBackend> {
  const Tone = await import('tone');
  const transport = Tone.getTransport();
  const context = Tone.getContext();

  return {
    transport: transport as unknown as AudioBackend['transport'],
    async start() {
      await Tone.start();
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
    currentTime() {
      return context.rawContext.currentTime;
    },
    outputLatency() {
      const raw = context.rawContext as unknown as { outputLatency?: number; baseLatency?: number };
      return raw.outputLatency || raw.baseLatency || 0;
    },
    atAudioTime(fn, time) {
      Tone.getDraw().schedule(fn, time);
    },
  };
}
