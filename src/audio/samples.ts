// Recorded instrument sounds, one short file per few notes, taken from the
// MuseScore_General SoundFont (MIT licence; FluidR3 by Frank Wen, FluidR3Mono
// by Michael Cowgill, adaptation by S. Christian Collins; its grand piano is
// built from the public-domain "Splendid Grand" samples). See
// public/samples/LICENSE.md. Only the files near the piece's range are
// downloaded, and the sampler stretches each file to the notes around it.
import type { Part } from '../model/score';
import type { Timbre } from './timbre';

export type SampleKind = 'piano' | 'choir' | 'organ' | 'strings' | 'clarinet';

/** MIDI range of each set of files, one file every STEP semitones from low. */
export const SAMPLE_SETS: Record<SampleKind, { low: number; high: number }> = {
  piano: { low: 21, high: 108 },
  choir: { low: 36, high: 84 },
  organ: { low: 24, high: 96 },
  strings: { low: 28, high: 100 },
  clarinet: { low: 36, high: 96 },
};
export const SAMPLE_STEP = 3;

const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

/** File name of a sampled note, e.g. 69 -> "A4". */
export function noteFileName(midi: number): string {
  return `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

/** Which recorded sound a part plays with its current timbre. */
export function sampleKindFor(part: Part, timbre: Timbre): SampleKind {
  if (part.kind === 'instrument') {
    if (part.family === 'organ') return 'organ';
    if (part.family === 'strings') return 'strings';
    return 'piano';
  }
  // The voice being highlighted: a clarinet, which holds long notes (a piano
  // fades) and does not blend into a piano accompaniment.
  return timbre === 'lead' ? 'clarinet' : 'choir';
}

/** Sampled notes to download for the range low..high (MIDI), with one file of margin. */
export function notesToLoad(kind: SampleKind, low: number, high: number): number[] {
  const set = SAMPLE_SETS[kind];
  const from = Math.max(set.low, low - SAMPLE_STEP);
  const to = Math.min(set.high, high + SAMPLE_STEP);
  const notes: number[] = [];
  for (let n = set.low; n <= set.high; n += SAMPLE_STEP) if (n >= from && n <= to) notes.push(n);
  if (notes.length === 0) {
    // Outside the set: the nearest file, stretched.
    notes.push(low > set.high ? set.high - ((set.high - set.low) % SAMPLE_STEP) : set.low);
  }
  return notes;
}

/** Sounds a set of parts needs: every kind any of their timbres can use. */
export function kindsFor(parts: readonly Part[]): SampleKind[] {
  const kinds = new Set<SampleKind>();
  for (const part of parts) {
    for (const timbre of ['normal', 'lead', 'background'] as const) kinds.add(sampleKindFor(part, timbre));
  }
  return [...kinds];
}

/** Address of a sampled note's file, relative to the page. */
export function sampleFile(kind: SampleKind, midi: number): string {
  return `samples/${kind}/${noteFileName(midi)}.mp3`;
}

/** Every file a set of parts needs for notes in low..high (MIDI). */
export function sampleFilesFor(parts: readonly Part[], low: number, high: number): Array<{ kind: SampleKind; midi: number; file: string }> {
  return kindsFor(parts).flatMap((kind) => notesToLoad(kind, low, high).map((midi) => ({ kind, midi, file: sampleFile(kind, midi) })));
}

// Downloads shared by the early fetch (right after a score opens, before
// anyone presses play) and the audio engine, so each file comes once.
const downloads = new Map<string, Promise<ArrayBuffer>>();
const decoded = new Map<string, Promise<AudioBuffer>>();
type SampleDecoder = (bytes: ArrayBuffer) => Promise<AudioBuffer>;

/** Shared decode cache: a successful offline predecode is reused by the
 * actual playback context. AudioBuffer carries its own sample rate. */
export function decodeSample(file: string, decode: SampleDecoder, fetcher?: typeof fetch): Promise<AudioBuffer> {
  const url = new URL(file, document.baseURI).toString();
  let pending = decoded.get(url);
  if (!pending) {
    pending = fetchSample(file, fetcher).then(bytes => decode(bytes.slice(0)));
    const entry = pending;
    decoded.set(url, entry);
    void entry.catch(() => { if (decoded.get(url) === entry) decoded.delete(url); });
  }
  return pending;
}

/** Offline decoding neither plays sound nor opens the live audio output.
 * Browsers without this API still prefetch the compressed bytes. */
let offlineContext: OfflineAudioContext | undefined;
export function offlineSampleDecoder(): SampleDecoder | undefined {
  const Ctor = globalThis.OfflineAudioContext ?? (globalThis as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!Ctor) return undefined;
  try {
    offlineContext ??= new Ctor(1, 1, 44100);
    const context = offlineContext;
    return bytes => context.decodeAudioData(bytes);
  } catch {
    return undefined;
  }
}

/**
 * The bytes of a sample file, downloaded once per visit. A failed download
 * is forgotten, so the next ask tries again.
 */
export function fetchSample(file: string, fetcher: typeof fetch = fetch): Promise<ArrayBuffer> {
  const url = new URL(file, document.baseURI).toString();
  let download = downloads.get(url);
  if (!download) {
    download = fetcher(url).then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.arrayBuffer();
    });
    download.catch(() => downloads.delete(url));
    downloads.set(url, download);
  }
  return download;
}

/**
 * Downloads the files, reporting how many are done; never rejects (a file
 * that fails leaves the voices with their synthesized sound).
 */
export async function prefetchSamples(files: readonly string[], onProgress?: (done: number, total: number) => void, fetcher?: typeof fetch, decode?: SampleDecoder): Promise<void> {
  let done = 0;
  onProgress?.(0, files.length);
  await Promise.all(
    files.map((file) =>
      (decode ? decodeSample(file, decode, fetcher) : fetchSample(file, fetcher))
        .catch(() => undefined)
        .then(() => onProgress?.(++done, files.length)),
    ),
  );
}

/** Forgets the downloads (tests). */
export function clearSampleDownloads(): void {
  downloads.clear();
  decoded.clear();
}
