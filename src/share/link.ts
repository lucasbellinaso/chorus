// Score links: the score travels inside the link, after "#". Chorus turns
// the MusicXML into its compact text (compact.ts), packs it with LZMA
// (lzma.ts) and writes it in base64 (+ and /, no padding). Browsers never send
// the part after "#" to the server, so the score goes straight from the
// sender's phone to the singer's without being stored or published by Chorus.
import { ImportError } from '../import';
import { CompactUnsupported, fromCompact, toCompact } from './compact';
import { packText, unpackText } from './lzma';

/**
 * Link format: "s4." then standard base64 (A–Z a–z 0–9 + /) without "=", so
 * no character that WhatsApp formats ("_" turned the rest of an iPhone link
 * into italics). Inside: the compact text, or, for a score with something
 * the compact text does not hold, the MusicXML itself; either may start with
 * a line naming the piece and the parts a split link carries.
 */
export const LINK_PREFIX = 's4.';
/** Links from earlier versions of Chorus ("s1." to "s3."), no longer read. */
const OLD_LINK = /^s[1-3]\./;

/** Which piece a link with only some parts belongs to, and which parts. */
export interface PieceInfo {
  /** Short hash of the whole score: links of one piece share it. */
  id: string;
  /** Parts in the whole score. */
  total: number;
  /** Positions (from 0) in the whole score of the parts in this link. */
  parts: number[];
}

/**
 * How far into a message the link may end. WhatsApp on Android makes a link
 * clickable only up to about 4 000 characters from the start of the message
 * (measured by the maintainer on 2026-12-25; WhatsApp on the iPhone opened
 * one of 18 000). The conductor cannot know each singer's phone, so the
 * Android limit, with a margin, is the one Chorus keeps. A message with a
 * link of about 2 800 characters opened after a single "Ler mais".
 */
export const MAX_LINK_END = 3800;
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
/** Standard base64 without "=" padding: no character WhatsApp formats. */
export function toLinkBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/=+$/, '');
}

export function fromLinkBase64(text: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]*$/.test(text)) throw new ImportError('not-xml', 'bad link characters');
  const binary = atob(text + '='.repeat((4 - (text.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * The score with only some of its parts (by MusicXML part id), for a link
 * that would be too long with all of them. Tempo marks that only the parts
 * left out carried (a piano part often holds them) are copied into the
 * first part kept, at the same place, so the piece keeps its tempo.
 */
export function keepParts(xml: string, partIds: readonly string[]): string {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) throw new ImportError('not-xml');
  const keep = new Set(partIds);
  const allParts = Array.from(doc.getElementsByTagName('part'));
  const kept = allParts.filter((el) => keep.has(el.getAttribute('id') ?? ''));
  const dropped = allParts.filter((el) => !keep.has(el.getAttribute('id') ?? ''));
  if (kept.length > 0 && dropped.length > 0) carryTempos(doc, kept, dropped);
  for (const el of [...Array.from(doc.getElementsByTagName('score-part')), ...allParts]) {
    if (!keep.has(el.getAttribute('id') ?? '')) el.parentNode?.removeChild(el);
  }
  // Brackets and braces that no longer group anything would point at missing parts.
  for (const group of Array.from(doc.getElementsByTagName('part-group'))) group.parentNode?.removeChild(group);
  return new XMLSerializer().serializeToString(doc);
}

/** Tempo marks of a part, per measure: where (in whole notes) and how fast. */
function tempoMarks(part: Element): Array<Array<{ at: number; bpm: string }>> {
  let divisions = 1;
  return Array.from(part.children)
    .filter((m) => m.localName === 'measure')
    .map((measure) => {
      const marks: Array<{ at: number; bpm: string }> = [];
      let cursor = 0;
      for (const el of Array.from(measure.children)) {
        const duration = Number(el.querySelector(':scope > duration')?.textContent ?? 0) || 0;
        if (el.localName === 'attributes') divisions = Number(el.querySelector(':scope > divisions')?.textContent ?? divisions) || divisions;
        else if (el.localName === 'note') {
          if (!el.querySelector(':scope > chord') && !el.querySelector(':scope > grace')) cursor += duration;
        } else if (el.localName === 'backup') cursor = Math.max(0, cursor - duration);
        else if (el.localName === 'forward') cursor += duration;
        else if (el.localName === 'sound' || el.localName === 'direction') {
          const sound = el.localName === 'sound' ? el : el.querySelector(':scope > sound');
          const bpm = sound?.getAttribute('tempo');
          const offset = el.localName === 'direction' ? Number(el.querySelector(':scope > offset')?.textContent ?? 0) || 0 : 0;
          if (bpm && Number(bpm) > 0) marks.push({ at: Math.max(0, cursor + offset) / (divisions * 4), bpm });
        }
      }
      return marks;
    });
}

/** Divisions in force at the start of each measure of a part. */
function divisionsPerMeasure(part: Element): number[] {
  let divisions = 1;
  return Array.from(part.children)
    .filter((m) => m.localName === 'measure')
    .map((measure) => {
      const first = measure.querySelector(':scope > attributes > divisions');
      if (first) divisions = Number(first.textContent) || divisions;
      return divisions;
    });
}

function carryTempos(doc: Document, kept: Element[], dropped: Element[]): void {
  const have = kept.map(tempoMarks);
  const target = kept[0]!;
  const measures = Array.from(target.children).filter((m) => m.localName === 'measure');
  const divisions = divisionsPerMeasure(target);
  const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  dropped.map(tempoMarks).forEach((partMarks) =>
    partMarks.forEach((marks, index) => {
      const measure = measures[index];
      if (!measure) return;
      for (const mark of marks) {
        if (have.some((part) => part[index]?.some((m) => same(m.at, mark.at)))) continue;
        const divs = Math.round(mark.at * (divisions[index] ?? 1) * 4);
        const sound = doc.createElement('sound');
        sound.setAttribute('tempo', mark.bpm);
        const nodes: Element[] = [sound];
        if (divs > 0) {
          const move = (name: string) => {
            const el = doc.createElement(name);
            const duration = doc.createElement('duration');
            duration.textContent = String(divs);
            el.append(duration);
            return el;
          };
          nodes.unshift(move('forward'));
          nodes.push(move('backup'));
        }
        // After the measure's opening attributes and print settings.
        let before: Element | null = measure.firstElementChild;
        while (before && (before.localName === 'attributes' || before.localName === 'print')) before = before.nextElementSibling;
        for (const node of nodes) measure.insertBefore(node, before);
        have[0]![index] = [...(have[0]![index] ?? []), mark];
      }
    }),
  );
}

/** The id links of one piece share: a hash of the whole score as sent. */
export function pieceIdFor(xml: string): string {
  const text = minifyMusicXml(xml);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * Packs MusicXML into the text that goes after "#". A link with only some
 * parts also names its piece and their places in it, and its part ids become
 * P1, P2... by those places, so that links of one piece can be joined.
 */
export async function encodeScore(xml: string, piece?: PieceInfo): Promise<string> {
  const minified = minifyMusicXml(piece ? placeIds(xml, piece.parts) : xml);
  const body = compactOrNull(minified) ?? minified;
  const head = piece ? `!${piece.id}|${piece.total}|${ranges(piece.parts)}\n` : '';
  return LINK_PREFIX + toLinkBase64(await packText(head + body));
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

export interface DecodedLink {
  xml: string;
  piece?: PieceInfo;
}

/** Reads the score back from the text after "#". */
export async function decodeScore(fragment: string): Promise<DecodedLink> {
  const payload = fragment.startsWith('#') ? fragment.slice(1) : fragment;
  if (OLD_LINK.test(payload)) throw new ImportError('link-old', 'link from an earlier version');
  if (!payload.startsWith(LINK_PREFIX)) throw new ImportError('not-xml', 'not a score link');
  const body = cleanLinkBody(payload.slice(LINK_PREFIX.length));
  // Base64 never leaves a single character over: the link was cut.
  if (body.length % 4 === 1) throw new ImportError('link-cut', `cut at ${payload.length} characters`);
  let bytes: Uint8Array;
  try {
    bytes = fromLinkBase64(body);
  } catch {
    throw new ImportError('zip-invalid', 'damaged score link');
  }
  let text: string;
  try {
    text = await unpackText(bytes);
  } catch {
    // Almost always the end of a long link left behind by the messaging app.
    throw new ImportError('link-cut', `cut at ${payload.length} characters`);
  }
  let piece: PieceInfo | undefined;
  if (text.startsWith('!')) {
    const end = text.indexOf('\n');
    const [id, total, parts] = text.slice(1, end).split('|');
    piece = { id: id ?? '', total: Number(total), parts: fromRanges(parts ?? '') };
    text = text.slice(end + 1);
  }
  try {
    return { xml: text.startsWith('<') ? text : fromCompact(text), ...(piece ? { piece } : {}) };
  } catch {
    throw new ImportError('zip-invalid', 'damaged score link');
  }
}

/** "0-4,6" for parts 0 to 4 and 6. */
function ranges(parts: number[]): string {
  const out: string[] = [];
  const sorted = [...parts].sort((a, b) => a - b);
  for (let i = 0; i < sorted.length; i++) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++;
    out.push(j > i ? `${sorted[i]}-${sorted[j]}` : String(sorted[i]));
    i = j;
  }
  return out.join(',');
}

function fromRanges(text: string): number[] {
  const out: number[] = [];
  for (const piece of text.split(',').filter(Boolean)) {
    const [a, b] = piece.split('-').map(Number);
    for (let n = a!; n <= (b ?? a!); n++) out.push(n);
  }
  return out;
}

/** Part ids by place in the whole score: P1, P2... */
function placeIds(xml: string, places: number[]): string {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) throw new ImportError('not-xml');
  const renamed = new Map<string, string>();
  Array.from(doc.getElementsByTagName('score-part')).forEach((el, k) => {
    const id = `P${(places[k] ?? k) + 1}`;
    renamed.set(el.getAttribute('id') ?? '', id);
    el.setAttribute('id', id);
    // Instruments inside the part are named after it: "P1-I1".
    for (const inner of Array.from(el.querySelectorAll('[id]'))) inner.setAttribute('id', `${id}-I${inner.getAttribute('id')?.split('-I')[1] ?? '1'}`);
  });
  for (const el of Array.from(doc.getElementsByTagName('part'))) el.setAttribute('id', renamed.get(el.getAttribute('id') ?? '') ?? el.getAttribute('id') ?? '');
  for (const el of Array.from(doc.querySelectorAll('instrument[id]'))) {
    const [part, rest] = (el.getAttribute('id') ?? '').split('-I');
    if (renamed.has(part ?? '')) el.setAttribute('id', `${renamed.get(part ?? '')}-I${rest ?? '1'}`);
  }
  return new XMLSerializer().serializeToString(doc);
}

/**
 * Joins two links of the same piece: every part once, in the whole score's
 * order. The first score's parts win when both carry one.
 */
export function joinParts(first: DecodedLink & { piece: PieceInfo }, second: DecodedLink & { piece: PieceInfo }): DecodedLink & { piece: PieceInfo } {
  const doc = new DOMParser().parseFromString(first.xml, 'application/xml');
  const other = new DOMParser().parseFromString(second.xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0 || other.getElementsByTagName('parsererror').length > 0) throw new ImportError('not-xml');
  const byPlace = new Map<number, { head: Element; body: Element }>();
  const collect = (d: Document, places: number[], own: boolean) => {
    const heads = Array.from(d.getElementsByTagName('score-part'));
    const bodies = new Map(Array.from(d.getElementsByTagName('part')).map((p) => [p.getAttribute('id') ?? '', p]));
    heads.forEach((head, k) => {
      const place = places[k];
      const body = bodies.get(head.getAttribute('id') ?? '');
      if (place === undefined || !body || byPlace.has(place)) return;
      byPlace.set(place, own ? { head, body } : { head: doc.importNode(head, true) as Element, body: doc.importNode(body, true) as Element });
    });
  };
  collect(doc, first.piece.parts, true);
  collect(other, second.piece.parts, false);
  const list = doc.getElementsByTagName('part-list')[0];
  const root = doc.documentElement;
  if (!list) throw new ImportError('not-xml');
  for (const { head, body } of byPlace.values()) {
    head.parentNode?.removeChild(head);
    body.parentNode?.removeChild(body);
  }
  const places = [...byPlace.keys()].sort((a, b) => a - b);
  for (const place of places) {
    const { head, body } = byPlace.get(place)!;
    list.appendChild(head);
    root.appendChild(body);
  }
  return { xml: new XMLSerializer().serializeToString(doc), piece: { ...first.piece, parts: places } };
}

/**
 * Undoes what apps may do to a link on its way: escapes (%2B, %2F), "+"
 * turned into spaces, and line breaks or spaces put into a long link.
 */
function cleanLinkBody(body: string): string {
  let text = body;
  if (text.includes('%')) {
    try {
      text = decodeURIComponent(text);
    } catch {
      text = text.replace(/%2B/gi, '+').replace(/%2F/gi, '/');
    }
  }
  text = text.replace(/[\r\n\t]+/g, '');
  return text.replace(/ /g, '+');
}

/** True when the address fragment carries a score link, old ones included. */
export function hasScoreInFragment(hash: string): boolean {
  return /^#?s\d\./.test(hash);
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
  const after = [composer.trim(), lead.trim()].filter(Boolean).join(' · ');
  if (after) lines.push(after);
  // The link goes last, so "the blue link at the end of the message" is
  // always true; what comes before it is short, because WhatsApp on Android
  // cuts a link that ends too far from the message's start. A message long
  // enough to fold under "Ler mais" says so just before the link.
  const before = lines.join('\n').length + 1;
  if (readMore && before + link.length > READ_MORE_FROM) lines.push(readMore);
  lines.push(link);
  return lines.join('\n');
}
