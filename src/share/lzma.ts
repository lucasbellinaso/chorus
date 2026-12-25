// LZMA for score links: about 7% shorter than deflate on long scores. The
// LZMA-JS code (src/vendor/lzma, MIT, about 9 KB gzipped) loads only when a
// link is made or opened. Its 13-byte header (settings, dictionary size and
// length) is left out of the link: the settings never change, and the length
// goes first as a variable-length number of one to three bytes.

const PROPERTIES = 0x5d; // lc 3, lp 0, pb 2: what LZMA-JS level 9 writes
const DICTIONARY = 1 << 16; // the level-9 dictionary of the vendored copy
const LEVEL = 9;

async function lzma() {
  return (await import('../vendor/lzma/lzma.js')).LZMA;
}

export async function packText(text: string): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  const out = (await lzma()).compress(Array.from(bytes), LEVEL);
  const body = Uint8Array.from(out.slice(13), (b) => b & 0xff);
  const length = varint(bytes.length);
  const packed = new Uint8Array(length.length + body.length);
  packed.set(length);
  packed.set(body, length.length);
  return packed;
}

export async function unpackText(packed: Uint8Array): Promise<string> {
  let length = 0;
  let shift = 0;
  let at = 0;
  for (;;) {
    if (at >= packed.length || at > 4) throw new Error('lzma: no length');
    const byte = packed[at++]!;
    length += (byte & 0x7f) * 2 ** shift;
    shift += 7;
    if (byte < 0x80) break;
  }
  const header = [PROPERTIES, DICTIONARY & 0xff, (DICTIONARY >> 8) & 0xff, (DICTIONARY >> 16) & 0xff, (DICTIONARY >>> 24) & 0xff];
  for (let i = 0; i < 8; i++) header.push(i < 4 ? Math.floor(length / 2 ** (8 * i)) & 0xff : 0);
  const input = [...header, ...Array.from(packed.subarray(at))].map((b) => (b > 127 ? b - 256 : b));
  const out = (await lzma()).decompress(input);
  const text = typeof out === 'string' ? out : new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(out, (b) => b & 0xff));
  if (new TextEncoder().encode(text).length !== length) throw new Error('lzma: short');
  return text;
}

function varint(value: number): number[] {
  const out: number[] = [];
  let rest = value;
  do {
    const low = rest % 128;
    rest = Math.floor(rest / 128);
    out.push(rest > 0 ? low | 0x80 : low);
  } while (rest > 0);
  return out;
}
