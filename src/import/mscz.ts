// MuseScore files (.mscz). Chorus converts them to MusicXML with webmscore
// (MuseScore 4.0 compiled to WebAssembly), loaded only when such a file is
// opened. webmscore can silently drop notes from files saved by some newer
// MuseScore versions, so the conversion is checked: the notes counted in the
// original file must all reach the MusicXML, or the file is refused.
import { ImportError } from './musicxml';
import { listZipEntries, readZipEntry } from './zip';

export interface MsczInfo {
  /** "4.60" etc., from <museScore version>. */
  formatVersion: string;
  /** MuseScore version that saved the file, from <programVersion>. */
  programVersion: string;
  /** Notes in the main score (parts/excerpts excluded), grace notes included. */
  noteCount: number;
}

/** Reads the .mscx inside an .mscz and counts its notes, without webmscore. */
export async function inspectMscz(bytes: Uint8Array): Promise<MsczInfo> {
  const entries = listZipEntries(bytes);
  const decoder = new TextDecoder();
  let rootPath: string | undefined;
  const container = entries.find((e) => e.name === 'META-INF/container.xml');
  if (container) {
    const doc = new DOMParser().parseFromString(decoder.decode(await readZipEntry(bytes, container)), 'application/xml');
    // MuseScore 4 lists the style file and thumbnail too; the score is the .mscx.
    rootPath = Array.from(doc.getElementsByTagName('rootfile'))
      .map((r) => r.getAttribute('full-path') ?? '')
      .find((path) => /\.mscx$/i.test(path));
  }
  const entry = entries.find((e) => e.name === rootPath) ?? entries.find((e) => /^[^/]+\.mscx$/i.test(e.name));
  if (!entry) throw new ImportError('mxl-no-score', 'no .mscx in .mscz');
  const doc = new DOMParser().parseFromString(decoder.decode(await readZipEntry(bytes, entry)), 'application/xml');
  const root = doc.documentElement;
  if (doc.getElementsByTagName('parsererror').length > 0 || root.localName !== 'museScore') throw new ImportError('not-musicxml', 'not a MuseScore file');
  const score = Array.from(root.children).find((c) => c.localName === 'Score');
  let noteCount = 0;
  if (score) {
    // Count notes in the score's own staves; nested <Score> elements are part
    // excerpts in older files and would count notes twice.
    const walk = (el: Element) => {
      for (const child of Array.from(el.children)) {
        if (child.localName === 'Score') continue;
        if (child.localName === 'Note') noteCount++;
        walk(child);
      }
    };
    for (const staff of Array.from(score.children).filter((c) => c.localName === 'Staff')) walk(staff);
  }
  return {
    formatVersion: root.getAttribute('version') ?? '',
    programVersion: root.getElementsByTagName('programVersion')[0]?.textContent?.trim() ?? '',
    noteCount,
  };
}

/** Counts notated notes (grace and cue notes included) in MusicXML. */
export function countMusicXmlNotes(xml: string): number {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  let count = 0;
  for (const note of Array.from(doc.getElementsByTagName('note'))) {
    if (Array.from(note.children).some((c) => c.localName === 'pitch' || c.localName === 'unpitched')) count++;
  }
  return count;
}

/** Throws unless the MusicXML kept every note of the original file. */
export function checkConversion(info: MsczInfo, xml: string): void {
  const converted = countMusicXmlNotes(xml);
  if (converted < info.noteCount) {
    throw new ImportError('mscz-incomplete', `${converted} of ${info.noteCount} notes; saved by MuseScore ${info.programVersion} (format ${info.formatVersion})`);
  }
}

interface WebMscoreScore {
  saveXml(): Promise<string>;
  destroy(soft?: boolean): void;
}
interface WebMscoreModule {
  ready: Promise<void>;
  load(format: 'mscz', data: Uint8Array): Promise<WebMscoreScore>;
}

let webmscorePromise: Promise<WebMscoreModule> | undefined;

/** Loads webmscore from the copy served with the site (vendor/webmscore). */
function loadWebMscore(): Promise<WebMscoreModule> {
  webmscorePromise ??= (async () => {
    const url = new URL('vendor/webmscore/webmscore.mjs', document.baseURI).href;
    const mod = (await import(/* @vite-ignore */ url)) as { default: WebMscoreModule };
    await mod.default.ready;
    return mod.default;
  })();
  webmscorePromise.catch(() => (webmscorePromise = undefined));
  return webmscorePromise;
}

/** Converts .mscz bytes to checked MusicXML. Downloads about 7 MB the first time. */
export async function convertMscz(bytes: Uint8Array): Promise<string> {
  const info = await inspectMscz(bytes);
  let WebMscore: WebMscoreModule;
  try {
    WebMscore = await loadWebMscore();
  } catch {
    throw new ImportError('mscz-converter-unavailable');
  }
  let score: WebMscoreScore | undefined;
  try {
    score = await WebMscore.load('mscz', bytes.slice());
    const xml = await score.saveXml();
    checkConversion(info, xml);
    return xml;
  } catch (error) {
    if (error instanceof ImportError) throw error;
    throw new ImportError('mscz-incomplete', String(error));
  } finally {
    try {
      score?.destroy();
    } catch {
      /* ignore */
    }
  }
}
