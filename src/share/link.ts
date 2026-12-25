// Score links: the MusicXML travels inside the link, after "#", compressed
// with deflate and written in base64 (+ and /, no padding). Browsers never send the part after
// "#" to the server, so the score goes straight from the sender's phone to
// the singer's without being stored or published by Chorus.
import { ImportError } from '../import';
import { CompactUnsupported, fromCompact, toCompact } from './compact';

/**
 * Current link format: "s2." then standard base64 (A–Z a–z 0–9 + /) without
 * "=". The first format, "s1.", used base64url, whose "_" WhatsApp on the
 * iPhone reads as italics inside the link and cuts the link there; s2 has no
 * "_", "*" or "~". Links in either format still open.
 */
export const LINK_PREFIX = 's2.';
const OLD_LINK_PREFIX = 's1.';
/**
 * Compact format: "s3." then base64 of the compact score text (compact.ts),
 * about four to six times shorter than s2. Scores with something the compact
 * text does not hold are sent as s2.
 */
export const COMPACT_PREFIX = 's3.';
/**
 * How far into a message the link may end. WhatsApp on Android makes a link
 * clickable only up to about 4 000 characters from the start of the message
 * (measured by the maintainer on 2026-12-25; WhatsApp on the iPhone opened
 * one of 18 000). The conductor cannot know each singer's phone, so the
 * Android limit, with a margin, is the one Chorus keeps.
 */
export const MAX_LINK_END = 3800;
/**
 * Up to here a link should open after one "Ler mais" on Android; past it
 * WhatsApp may ask for "Ler mais" again and again, which is hard for older
 * singers. An estimate until it is measured on a phone: Chorus suggests one
 * link per voice beyond it.
 */
export const ONE_TAP_LINK_END = 900;
/** Kept for the link alone. */
export const MAX_LINK_LENGTH = MAX_LINK_END;
/** Where the link ends in a shared message, counted from its start. */
export function linkEnd(message: string, link: string): number {
  const at = message.indexOf(link);
  return at < 0 ? message.length : at + link.length;
}

/** Positions, sizes and looks that Chorus works out itself when it draws. */
const LAYOUT_ATTRIBUTES = [
  'default-x', 'default-y', 'relative-x', 'relative-y', 'width', 'color', 'font-family', 'font-size', 'font-style',
  'font-weight', 'halign', 'valign', 'justify', 'enclosure', 'bezier-x', 'bezier-y', 'bezier-x2', 'bezier-y2',
  'line-length', 'dash-length', 'space-length', 'line-height', 'letter-spacing', 'dir',
];
/** Blocks that hold only page layout, credits, the editor's details or MIDI set-up. */
const DROPPED_ELEMENTS = [
  'print', 'defaults', 'credit', 'encoding', 'supports', 'miscellaneous', 'source', 'relation',
  'part-name-display', 'part-abbreviation-display', 'score-instrument', 'virtual-instrument', 'instrument',
  'midi-device', 'midi-channel', 'midi-bank', 'midi-unpitched', 'volume', 'pan', 'elevation', 'play',
  'staff-layout', 'system-layout', 'page-layout', 'measure-layout', 'appearance', 'instrument-sound', 'offset-x',
];

/**
 * Removes what does not change the music: comments, the DOCTYPE, whitespace
 * between tags, page-layout positions, sizes, colours and fonts, print and
 * credit blocks, the editor's details and MIDI set-up other than the
 * program. Notes, lyrics, dynamics, tempo, keys, repeats, stems, beams and
 * rights stay. Chorus lays the score out itself anyway.
 */
export function minifyMusicXml(xml: string): string {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) throw new ImportError('not-xml');
  const walker = doc.createTreeWalker(doc, 0x80 /* comments */ | 0x4 /* text */ | 0x1 /* elements */);
  const remove: Node[] = [];
  for (let node: Node | null = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === 8) remove.push(node);
    else if (node.nodeType === 3 && !(node.textContent ?? '').trim()) remove.push(node);
    else if (node.nodeType === 1) {
      const el = node as Element;
      if (DROPPED_ELEMENTS.includes(el.localName)) remove.push(el);
      else {
        for (const attr of LAYOUT_ATTRIBUTES) el.removeAttribute(attr);
        // Ids that only tie MIDI set-up and words to the layout; parts keep theirs.
        if (el.localName !== 'score-part' && el.localName !== 'part') el.removeAttribute('id');
      }
    }
  }
  for (const node of remove) node.parentNode?.removeChild(node);
  if (doc.doctype) doc.removeChild(doc.doctype);
  return new XMLSerializer().serializeToString(doc.documentElement);
}

/** Bytes read before a stream failed, kept on the error. */
class PartialStreamError extends Error {
  constructor(readonly partial: number) {
    super('stream failed');
  }
}

async function pump(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    let step: ReadableStreamReadResult<Uint8Array>;
    try {
      step = await reader.read();
    } catch {
      throw new PartialStreamError(length);
    }
    const { done, value } = step;
    if (done) break;
    chunks.push(value);
    length += value.length;
  }
  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

function streamOf(bytes: Uint8Array): ReadableStream<BufferSource> {
  return new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(bytes as Uint8Array<ArrayBuffer>);
      controller.close();
    },
  });
}

/** Standard base64 without "=" padding: no character WhatsApp formats. */
export function toLinkBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/=+$/, '');
}

export function fromLinkBase64(text: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]*$/.test(text)) throw new ImportError('not-xml', 'bad link characters');
  return fromBase64Url(text.replace(/\+/g, '-').replace(/\//g, '_'));
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new ImportError('not-xml', 'bad link characters');
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * The score with only some of its parts (by MusicXML part id), for a link
 * that would be too long with all of them.
 */
export function keepParts(xml: string, partIds: readonly string[]): string {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) throw new ImportError('not-xml');
  const keep = new Set(partIds);
  for (const el of [...Array.from(doc.getElementsByTagName('score-part')), ...Array.from(doc.getElementsByTagName('part'))]) {
    if (!keep.has(el.getAttribute('id') ?? '')) el.parentNode?.removeChild(el);
  }
  // Brackets and braces that no longer group anything would point at missing parts.
  for (const group of Array.from(doc.getElementsByTagName('part-group'))) group.parentNode?.removeChild(group);
  return new XMLSerializer().serializeToString(doc);
}

/** Compresses MusicXML into the text that goes after "#". */
export async function encodeScore(xml: string): Promise<string> {
  const minified = minifyMusicXml(xml);
  const compact = compactOrNull(minified);
  const text = compact ?? minified;
  return (compact ? COMPACT_PREFIX : LINK_PREFIX) + (await deflateBase64(text));
}

/** The s2 link of a score, without trying the compact format. */
export async function encodeScoreS2(xml: string): Promise<string> {
  return LINK_PREFIX + (await deflateBase64(minifyMusicXml(xml)));
}

async function deflateBase64(text: string): Promise<string> {
  const compressed = await pump(streamOf(new TextEncoder().encode(text)).pipeThrough(new CompressionStream('deflate-raw')));
  return toLinkBase64(compressed);
}

/** The compact text, when it holds the whole score and reads back the same. */
function compactOrNull(minified: string): string | null {
  try {
    const compact = toCompact(minified);
    return toCompact(fromCompact(compact)) === compact ? compact : null;
  } catch (error) {
    if (!(error instanceof CompactUnsupported)) console.warn('compact link', error);
    return null;
  }
}

/** Reads the MusicXML back from the text after "#". */
export async function decodeScore(fragment: string): Promise<string> {
  const payload = fragment.startsWith('#') ? fragment.slice(1) : fragment;
  const compact = payload.startsWith(COMPACT_PREFIX);
  const current = compact || payload.startsWith(LINK_PREFIX);
  if (!current && !payload.startsWith(OLD_LINK_PREFIX)) throw new ImportError('not-xml', 'not a score link');
  const body = cleanLinkBody(payload.slice(LINK_PREFIX.length), current);
  // Base64 never leaves a single character over: the link was cut.
  if (body.length % 4 === 1) throw new ImportError('link-cut', `cut at ${payload.length} characters`);
  let bytes: Uint8Array;
  try {
    bytes = current ? fromLinkBase64(body) : fromBase64Url(body);
  } catch {
    throw new ImportError('zip-invalid', 'damaged score link');
  }
  try {
    const inflated = await pump(streamOf(bytes).pipeThrough(new DecompressionStream('deflate-raw')));
    const text = new TextDecoder().decode(inflated);
    return compact ? fromCompact(text) : text;
  } catch (error) {
    // Much of the score came out before the data ran short: cut, not garbled.
    if (error instanceof PartialStreamError && error.partial > 0) throw new ImportError('link-cut', `cut at ${payload.length} characters`);
    throw new ImportError('zip-invalid', 'damaged score link');
  }
}

/**
 * Undoes what apps may do to a link on its way: escapes (%2B, %2F), "+"
 * turned into spaces, and line breaks or spaces put into a long link.
 */
function cleanLinkBody(body: string, current: boolean): string {
  let text = body;
  if (text.includes('%')) {
    try {
      text = decodeURIComponent(text);
    } catch {
      text = text.replace(/%2B/gi, '+').replace(/%2F/gi, '/');
    }
  }
  text = text.replace(/[\r\n\t]+/g, '');
  return current ? text.replace(/ /g, '+') : text.replace(/ /g, '');
}

/** True when the address fragment carries a score. */
export function hasScoreInFragment(hash: string): boolean {
  const payload = hash.replace(/^#/, '');
  return payload.startsWith(LINK_PREFIX) || payload.startsWith(OLD_LINK_PREFIX) || payload.startsWith(COMPACT_PREFIX);
}

/**
 * Full link for a page address (query kept, fragment replaced). With a
 * title, a readable form of it goes in the query (?title=ave-verum-corpus)
 * so people see which piece the link opens; the page ignores it.
 */
export function buildScoreLink(pageUrl: string, payload: string, title?: string): string {
  const url = new URL(pageUrl);
  url.hash = '';
  const slug = title ? titleSlug(title) : '';
  if (slug) url.searchParams.set('title', slug);
  return `${url.toString()}#${payload}`;
}

/** Lower-case ASCII words joined by hyphens, at most 60 characters. */
export function titleSlug(title: string): string {
  return title
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
}

/**
 * Message sent with a score link. Link previews come from the page itself,
 * which is the same for every piece (the score travels after the #, which
 * previews do not read), so the piece's name goes in the message, in bold
 * for WhatsApp (*text*), with the composer below when known.
 */
/**
 * Past this length WhatsApp shows a long message shortened with "Ler mais",
 * and a link tapped there opens only the part on screen.
 */
export const READ_MORE_FROM = 600;

export function shareMessage(title: string, composer: string, link: string, lead: string, parts = '', readMore = ''): string {
  const lines = [];
  const name = title.trim() ? `*${title.trim().replace(/\*/g, '')}*` : '';
  // A link with only some parts says which: "*Ave Verum* — Soprano e Contralto".
  const heading = [name, parts.trim()].filter(Boolean).join(' — ');
  if (heading) lines.push(heading);
  // A long link: tell singers to open the whole message first.
  if (readMore && link.length > READ_MORE_FROM) lines.push(readMore);
  // The link comes early: WhatsApp on Android counts from the message's start.
  lines.push(link);
  const after = [composer.trim(), lead.trim()].filter(Boolean).join(' · ');
  if (after) lines.push(after);
  return lines.join('\n');
}
