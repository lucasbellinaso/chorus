// Tone.js implementation of AudioBackend. The module is warmed when a
// score opens; the live context is still unlocked only in a user gesture.
// Sound: recorded instrument samples (audio/samples.ts) once they have
// downloaded: a choir sound for the voices, a clarinet for the voices chosen
// for rehearsal, and piano, organ or strings for the accompaniment. Before
// the samples arrive, or if they cannot be downloaded, each part falls back
// to a synthesized tone made in the browser.
import { outputBus } from './output-bus';
import type { Part } from '../model/score';
import { SecondOrderEase } from './ease';
import { AudioBlockedError, type AudioBackend, type ClickLike, type VoiceLike } from './player';
import type { Timbre } from './timbre';
import { SAMPLE_SETS, decodeSample, kindsFor, noteFileName, notesToLoad, sampleFile, sampleKindFor, type SampleKind } from './samples';

const START_TIMEOUT_MS = 3000;
/** Prime the module cache without starting playback. */
export function preloadTone(): Promise<typeof import('tone')> {
  return import('tone');
}

/**
 * context: an AudioContext created and resumed synchronously inside the
 * user's tap (see unlockAudio). Some in-app browsers (Android WebViews) only
 * let audio start inside the gesture itself, and loading Tone.js first would
 * lose it.
 */
export async function createToneBackend(context?: AudioContext): Promise<AudioBackend> {
  const Tone = await preloadTone();
  // Tone may create a default context on import; dispose it when adopting
  // the actual context unlocked in the user gesture.
  if (context) Tone.setContext(context, true);
  const transport = Tone.getTransport();
  const toneContext = Tone.getContext();
  // Every part and the metronome go through this gain, which pause fades out.
  const bus = outputBus(context ?? toneContext.rawContext as AudioContext);
  const master = new Tone.Gain(1).connect(bus);
  const FADE_OUT = 0.025;
  const FADE_IN = 0.01;

  // Downloaded sample buffers, shared by every part: kind -> MIDI note -> buffer.
  const buffers = new Map<SampleKind, Map<number, InstanceType<typeof Tone.ToneAudioBuffer>>>();
  let bufferVersion = 0;
  async function loadSamples(kind: SampleKind, notes: number[]): Promise<void> {
    const have = buffers.get(kind) ?? new Map();
    buffers.set(kind, have);
    const missing = notes.filter((n) => !have.has(n));
    // Reuse offline-decoded buffers, or decode in the live context if
    // offline decoding is unsupported or failed. One failure must not
    // discard all the usable samples for this instrument.
    const decode = (bytes: ArrayBuffer) => toneContext.decodeAudioData(bytes);
    const loaded = await Promise.allSettled(missing.map(async (n) => {
      const file = sampleFile(kind, n);
      let audio: AudioBuffer;
      try { audio = await decodeSample(file, decode); }
      catch { audio = await decodeSample(file, decode); }
      return [n, new Tone.ToneAudioBuffer(audio)] as const;
    }));
    let changed = false;
    for (const result of loaded) {
      if (result.status === 'fulfilled') {
        const [n, buffer] = result.value;
        if (!have.has(n)) { have.set(n, buffer); changed = true; }
      }
    }
    if (changed) bufferVersion++;
  }

  return {
    transport: transport as unknown as AudioBackend['transport'],
    async start() {
      // Tone.start() can wait forever where the browser refuses to start
      // audio; give up after a few seconds and say so instead of hanging.
      const isRunning = () => toneContext.state === 'running';
      if (isRunning()) return;
      let timer = 0;
      const timeout = new Promise<void>((resolve) => {
        timer = window.setTimeout(resolve, START_TIMEOUT_MS);
      });
      try { await Promise.race([Tone.start(), timeout]); }
      finally { window.clearTimeout(timer); }
      if (!isRunning()) throw new AudioBlockedError();
    },
    async prepare(parts, range) {
      await Promise.all(kindsFor(parts).map((kind) => loadSamples(kind, notesToLoad(kind, range.low, range.high))));
    },
    createVoice(part: Part, reference = false): VoiceLike {
      const channel = new Tone.Channel({ volume: 0, pan: 0 });
      if (reference) channel.connect(bus);
      else channel.connect(master);
      let timbre: Timbre = 'normal';
      let sound = voiceSound(part, timbre);
      const filter = new Tone.Filter({ frequency: sound.cutoff, type: 'lowpass', rolloff: -12 });
      // The level of the passage from the score's marks (p, f, crescendo),
      // eased by a second-order low-pass (see ease.ts) so it never jumps,
      // even inside a held note; the mixer's volume sits after it.
      const dynamics = new Tone.Gain(1);
      filter.connect(dynamics);
      dynamics.connect(channel);
      const ease = new SecondOrderEase(1);
      // Fallback synthesized tone.
      const synth = new Tone.PolySynth(Tone.Synth, { oscillator: sound.oscillator, envelope: sound.envelope, volume: sound.volume });
      synth.maxPolyphony = part.kind === 'instrument' ? 16 : 8;
      synth.connect(filter);
      // One sampler per recorded sound this part uses, made when its files arrive.
      const samplers = new Map<SampleKind, { sampler: InstanceType<typeof Tone.Sampler>; version: number; notes: Set<number> }>();
      function samplerFor(kind: SampleKind) {
        const have = buffers.get(kind);
        if (!have || have.size === 0) return undefined;
        let entry = samplers.get(kind);
        if (!entry) {
          const sampler = new Tone.Sampler({ release: kind === 'piano' ? 0.8 : 0.35, volume: 0 });
          sampler.connect(filter);
          entry = { sampler, version: -1, notes: new Set() };
          samplers.set(kind, entry);
        }
        if (entry.version !== bufferVersion) {
          for (const [n, buffer] of have) {
            if (!entry.notes.has(n)) {
              entry.sampler.add(noteFileName(n) as never, buffer as never);
              entry.notes.add(n);
            }
          }
          entry.version = bufferVersion;
        }
        return entry.sampler;
      }
      let selectedSampler: InstanceType<typeof Tone.Sampler> | undefined;
      function prime(): void {
        selectedSampler = undefined;
        try {
          const candidate = samplerFor(sampleKindFor(part, timbre));
          if (candidate?.loaded) selectedSampler = candidate;
        } catch (error) {
          console.warn('sampler unavailable, using synthesized voice', error);
        }
      }
      function applySampleLevel(): void {
        for (const [kind, entry] of samplers) entry.sampler.volume.value = sampleLevelDb(part, timbre, kind);
      }
      return {
        prime,
        trigger(midi, durationSec, time, accent = 1) {
          const frequency = Tone.Frequency(midi, 'midi').toFrequency();
          const duration = Math.max(0.03, durationSec - 0.02); // a short gap between repeated notes
          const kind = sampleKindFor(part, timbre);
          const sampler = selectedSampler;
          if (sampler) {
            sampler.volume.value = sampleLevelDb(part, timbre, kind);
            try {
              sampler.triggerAttackRelease(frequency, duration, time, noteVelocity(SAMPLE_VELOCITY, accent));
              return;
            } catch (error) {
              // One failed sample must not skip the scheduled note.
              selectedSampler = undefined;
              console.warn('sample attack failed, using synthesized voice', error);
            }
          }
          synth.triggerAttackRelease(frequency, duration, time, noteVelocity(SYNTH_VELOCITY, accent));
        },
        setDynamics(next, time, sudden, easeSec = DYNAMICS_TIME_CONSTANT) {
          const gain = dynamics.gain;
          if (sudden) {
            ease.jumpTo(next, time);
            gain.cancelScheduledValues(time);
            gain.setValueAtTime(next, time);
            return;
          }
          if (next === ease.goal) return;
          // Restart the curve from where the eased level is at this moment.
          const curve = ease.moveTo(next, time, easeSec);
          gain.cancelScheduledValues(time);
          gain.setValueAtTime(curve[0]!.value, time);
          for (const point of curve.slice(1)) gain.linearRampToValueAtTime(point.value, point.time);
        },
        releaseAll() {
          synth.releaseAll();
          for (const entry of samplers.values()) entry.sampler.releaseAll();
        },
        setVolumeDb(db) {
          channel.volume.rampTo(db, CONTROL_RAMP);
        },
        setTimbre(next) {
          timbre = next;
          sound = voiceSound(part, next);
          synth.releaseAll();
          synth.set({ oscillator: sound.oscillator, envelope: sound.envelope, volume: sound.volume } as never);
          filter.frequency.rampTo(sampleCutoff(part, next, sound.cutoff), 0.05);
          applySampleLevel();
          prime();
        },
        setPan(pan) {
          channel.pan.rampTo(pan, 0.05);
        },
        releaseTailSec() {
          const kind = sampleKindFor(part, timbre);
          return selectedSampler ? (kind === 'piano' ? 0.8 : 0.35) : sound.envelope.release;
        },
        dispose() {
          synth.dispose();
          for (const entry of samplers.values()) entry.sampler.dispose();
          filter.dispose();
          dynamics.dispose();
          channel.dispose();
        },
      };
    },
    createClick(): ClickLike {
      // Short woodblock-like tick: a fast-decaying square wave, higher on the
      // first beat of the measure.
      const channel = new Tone.Channel({ volume: 0 }).connect(master);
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
    startTime() {
      return toneContext.now();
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
    mute(time) {
      master.gain.cancelAndHoldAtTime(time);
      master.gain.linearRampToValueAtTime(0, time + FADE_OUT);
    },
    unmute(time) {
      master.gain.cancelAndHoldAtTime(time);
      master.gain.linearRampToValueAtTime(1, time + FADE_IN);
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

/** Extra level of the recorded sound, so the chosen voice stands out. */
/** Time constant of each easing stage when no tempo is known (see player.ts). */
export const DYNAMICS_TIME_CONSTANT = 0.15;
/** Ramp for volume changes from the controls (modes, mixer), against clicks. */
export const CONTROL_RAMP = 0.08;

/**
 * Velocity of a mezzo-forte note, leaving room above it for f and ff (the
 * score's loudness marks multiply it, see import/dynamics.ts).
 */
const SAMPLE_VELOCITY = 0.68;
const SYNTH_VELOCITY = 0.64;

/** Velocity of a note at a loudness gain (1 = mezzo-forte), at most 1. */
export function noteVelocity(base: number, gain: number): number {
  return Math.min(1, Math.max(0.05, base * gain));
}

/** Level of the highlighted voice's clarinet: 70 % of full amplitude. */
export const LEAD_LEVEL_DB = Math.round(20 * Math.log10(0.7) * 10) / 10;

export function sampleLevelDb(part: Part, timbre: Timbre, kind: SampleKind): number {
  if (part.kind === 'instrument') return kind === 'piano' ? -6 : -8;
  // The highlighted voice's clarinet: about 70 % of full level (-3 dB), so
  // it leads without covering the choir.
  if (timbre === 'lead') return LEAD_LEVEL_DB;
  if (timbre === 'background') return -4;
  return -2;
}

/**
 * Filter over a part's sound: open for the recorded samples except the
 * background voices, which are softened; the synthesized fallback keeps its
 * own value when no samples are in use.
 */
export function sampleCutoff(part: Part, timbre: Timbre, synthCutoff: number): number {
  if (part.kind !== 'instrument' && timbre === 'background') return 2400;
  return Math.max(synthCutoff, 12000);
}

/** For tests: the sets of recorded sounds. */
export const SAMPLE_KINDS = Object.keys(SAMPLE_SETS);
