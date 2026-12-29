// The graph uses the same recorded clarinet as a highlighted rehearsal voice.
// A sustained loop within each recording avoids retriggering or its release.
import { outputBus } from './output-bus';
import { decodeSample, notesToLoad, sampleFile, offlineSampleDecoder } from './samples';
import { midiHz } from '../tuner/pitch';
export type GraphToneMode = 'short' | 'continuous';
export const GRAPH_TONE_SEC = 2;
const RAMP_SEC = 0.025;
const SAMPLE_LEVEL = .45;
const FALLBACK_LEVEL = .18;

export function graphReferenceSample(hz: number) {
  const midi = Math.round(69 + 12 * Math.log2(hz / 440));
  const root = notesToLoad('clarinet', midi, midi).reduce((a,b) => Math.abs(b-midi)<Math.abs(a-midi)?b:a);
  return { root, file: sampleFile('clarinet', root), rate: hz / midiHz(root) };
}
export function prefetchGraphReference(hz: number): void {
  const decode = offlineSampleDecoder();
  if (decode) void decodeSample(graphReferenceSample(hz).file, decode).catch(() => undefined);
}

/** Match the steady-state waveform around the wrap, rather than jumping from
 * arbitrary phase or looping the attack/release. Actual sample pitch can be
 * slightly different from the nominal MIDI note, so match recorded samples. */
const cachedLoops = new WeakMap<AudioBuffer,[number,number]>();
export function graphLoop(buffer: AudioBuffer, root: number): [number, number] {
  const cached = cachedLoops.get(buffer);
  if (cached) return cached;
  if (buffer.duration < 3.8) return [buffer.duration*.25, buffer.duration*.75];
  const rate = buffer.sampleRate;
  const x = buffer.getChannelData(0);
  const period = rate / midiHz(root);
  const start = Math.round(rate * 1.5), end = Math.round(rate * 3.5);
  const radius = Math.ceil(period * 2), window = Math.ceil(period * 3);
  let best = end, cost = Infinity;
  for (let position = end-radius; position <= end+radius; position++) {
    let error = 0;
    for (let i=0; i<window; i+=2) {
      const d = x[start+i]! - x[position+i]!;
      error += d*d;
    }
    if (error < cost) { cost = error; best = position; }
  }
  const loop: [number,number] = [start/rate,best/rate];
  cachedLoops.set(buffer,loop);
  return loop;
}

async function recorded(context: AudioContext, hz: number): Promise<AudioBuffer | undefined> {
  if (typeof context.createBufferSource !== 'function' || typeof context.decodeAudioData !== 'function') return undefined;
  let timer: number | undefined;
  try {
    return await Promise.race([
      decodeSample(graphReferenceSample(hz).file, bytes => context.decodeAudioData(bytes)),
      new Promise<undefined>(resolve => { timer = window.setTimeout(resolve, 2000); }),
    ]);
  } catch { return undefined; }
  finally { clearTimeout(timer); }
}

export class PitchGraphTone {
  private generation = 0;
  private voice?: { source: AudioScheduledSourceNode; gain: GainNode; context: AudioContext };
  private mode: GraphToneMode | null = null;

  constructor(private readonly context: () => AudioContext,
    private readonly changed: (mode: GraphToneMode | null, failed?: boolean) => void,
    private readonly ready: () => Promise<void> = async () => undefined,
    private readonly started: (mode: GraphToneMode) => void = () => undefined) {}

  async play(hz: number, mode: GraphToneMode): Promise<void> {
    this.stop();
    const generation = this.generation;
    this.mode = mode;
    this.changed(mode);
    try {
      const context = this.context();
      const resumed = context.resume();
      void resumed.catch(() => undefined);
      const sample = recorded(context,hz);
      await resumed;
      await this.ready();
      const buffer = await sample;
      if (generation !== this.generation) return;
      if (context.state !== 'running') throw new Error('Audio context not running');
      let source: AudioScheduledSourceNode;
      if (buffer) {
        const player = context.createBufferSource();
        const info = graphReferenceSample(hz);
        player.buffer = buffer;
        player.playbackRate.value = info.rate;
        player.loop = true;
        [player.loopStart,player.loopEnd] = graphLoop(buffer,info.root);
        source = player;
      } else {
        const oscillator = context.createOscillator();
        oscillator.type = 'triangle'; // harmonics remain audible on small speakers
        oscillator.frequency.value = hz;
        source = oscillator;
      }
      const gain = context.createGain();
      this.voice = { source, gain, context };
      source.connect(gain);
      gain.connect(outputBus(context));
      const start = context.currentTime;
      const level = buffer ? SAMPLE_LEVEL : FALLBACK_LEVEL;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(level, start + RAMP_SEC);
      source.onended = () => {
        source.disconnect();
        gain.disconnect();
        if (generation !== this.generation) return;
        this.voice = undefined;
        this.mode = null;
        this.changed(null);
      };
      source.start(start);
      this.started(mode);
      if (mode === 'short') {
        const end = start + GRAPH_TONE_SEC;
        gain.gain.setValueAtTime(level, end - RAMP_SEC);
        gain.gain.linearRampToValueAtTime(0, end);
        source.stop(end);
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
      const { source, gain, context } = voice;
      gain.disconnect();
      source.disconnect();
      try { source.stop(context.currentTime); } catch { /* already stopped */ }
    }
    if (this.mode !== null) {
      this.mode = null;
      this.changed(null);
    }
  }
}
