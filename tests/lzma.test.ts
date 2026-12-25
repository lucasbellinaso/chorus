import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { packText, unpackText } from '../src/share/lzma';

describe('LZMA for links', () => {
  it('reads back any text, accents and emoji included', async () => {
    for (const text of ['', 'Ave', 'héllo 🎵 ' + 'abc'.repeat(200), readFileSync('tests/fixtures/satb-synthetic.musicxml', 'utf8')]) {
      expect(await unpackText(await packText(text))).toBe(text);
    }
  });

  it('refuses a cut stream', async () => {
    const packed = await packText(readFileSync('tests/fixtures/satb-synthetic-32bars.musicxml', 'utf8'));
    await expect(unpackText(packed.subarray(0, Math.floor(packed.length / 2)))).rejects.toThrow();
  });
});
