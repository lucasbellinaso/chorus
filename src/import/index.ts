// Entry point for opening scores. Detects the format from the bytes (and the
// file name as a hint) and returns the canonical score. Everything runs in
// the browser; files are never uploaded.
import type { Score } from '../model/score';
import { ImportError, parseMusicXml } from './musicxml';
import { isZip, listZipEntries, readZipEntry } from './zip';

export { ImportError, parseMusicXml } from './musicxml';
export type { ImportErrorCode } from './musicxml';

/** Reads the MusicXML document inside an .mxl container. */
export async function extractMxl(bytes: Uint8Array): Promise<string> {
  const entries = listZipEntries(bytes);
  const decoder = new TextDecoder();
  let rootPath: string | undefined;
  const container = entries.find((e) => e.name === 'META-INF/container.xml');
  if (container) {
    const xml = decoder.decode(await readZipEntry(bytes, container));
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const rootfiles = Array.from(doc.getElementsByTagName('rootfile'));
    const musicRoot =
      rootfiles.find((r) => (r.getAttribute('media-type') ?? 'application/vnd.recordare.musicxml+xml').includes('musicxml')) ??
      rootfiles[0];
    rootPath = musicRoot?.getAttribute('full-path') ?? undefined;
  }
  const entry =
    entries.find((e) => e.name === rootPath) ??
    entries.find((e) => !e.name.startsWith('META-INF/') && /\.(musicxml|xml)$/i.test(e.name));
  if (!entry) throw new ImportError('mxl-no-score');
  return decoder.decode(await readZipEntry(bytes, entry));
}

export type ScoreFormat = 'musicxml' | 'mxl' | 'mscz';

export function detectFormat(bytes: Uint8Array, fileName = ''): ScoreFormat {
  const lower = fileName.toLowerCase();
  if (isZip(bytes)) return lower.endsWith('.mscz') ? 'mscz' : 'mxl';
  const head = new TextDecoder().decode(bytes.subarray(0, 2048));
  if (/<score-(partwise|timewise)\b/.test(head) || /^\s*(\uFEFF)?<\?xml/.test(head)) return 'musicxml';
  throw new ImportError('unknown-format', fileName);
}

/** Opens MusicXML, MXL or MuseScore (.mscz) bytes, returning the score and the MusicXML text. */
export async function openScore(bytes: Uint8Array, fileName = ''): Promise<{ score: Score; xml: string }> {
  const format = detectFormat(bytes, fileName);
  let xml: string;
  if (format === 'mscz') {
    // Loaded on demand: the converter is about 7 MB.
    const { convertMscz } = await import('./mscz');
    xml = await convertMscz(bytes);
  } else {
    xml = format === 'mxl' ? await extractMxl(bytes) : new TextDecoder().decode(bytes);
  }
  return { score: parseMusicXml(xml), xml };
}

/** Opens MusicXML, MXL or MuseScore (.mscz) bytes. */
export async function importScore(bytes: Uint8Array, fileName = ''): Promise<Score> {
  return (await openScore(bytes, fileName)).score;
}
