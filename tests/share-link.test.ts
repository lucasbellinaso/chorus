// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMusicXml } from '../src/import';
import { buildTimeline } from '../src/timeline/timeline';
import { toLinkBase64, fromLinkBase64, MAX_LINK_END, MAX_LINK_LENGTH, linkEnd, buildScoreLink, keepParts, shareMessage, titleSlug, decodeScore, encodeScore, hasScoreInFragment, joinParts, minifyMusicXml, pieceIdFor } from '../src/share/link';

const satb = readFileSync('tests/fixtures/satb-synthetic.musicxml', 'utf8');
const satb32 = readFileSync('tests/fixtures/satb-synthetic-32bars.musicxml', 'utf8');

describe('score links', () => {
  it('round-trips the fixture to exactly the same score', async () => {
    const payload = await encodeScore(satb);
    expect(payload).not.toMatch(/[_*~=]/);
    expect(payload).toMatch(/^s4\.[A-Za-z0-9+/]+$/);
    const { xml } = await decodeScore(`#${payload}`);
    expect(parseMusicXml(xml)).toEqual(parseMusicXml(satb));
  });

  it('keeps short SATB scores well under the link limit', async () => {
    const short = buildScoreLink('https://lucasbellinaso.github.io/chorus/?lang=pt', await encodeScore(satb));
    const long = buildScoreLink('https://lucasbellinaso.github.io/chorus/', await encodeScore(satb32));
    console.info(`link length: 4 bars ${short.length} chars (MusicXML ${satb.length}); 32 bars ${long.length} chars (MusicXML ${satb32.length})`);
    expect(short.length).toBeLessThan(3000);
    expect(long.length).toBeLessThan(MAX_LINK_LENGTH);
  });

  it('drops layout and print data but keeps the music', () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE score-partwise PUBLIC "x" "y"><!-- c --><score-partwise version="4.0">
      <identification><rights>CC0</rights><encoding><software>X</software></encoding></identification>
      <defaults><scaling/></defaults><credit page="1"><credit-words>T</credit-words></credit>
      <part-list><score-part id="P1"><part-name>S</part-name></score-part></part-list>
      <part id="P1"><measure number="1" width="200"><print new-system="yes"/>
        <note default-x="12" default-y="-5"><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration>
        <lyric default-y="-80" number="1"><text>la</text></lyric></note></measure></part></score-partwise>`;
    const min = minifyMusicXml(xml);
    expect(min).not.toMatch(/DOCTYPE|<!--|default-[xy]|<print|<defaults|<credit|<encoding|>\s+</);
    expect(min).toContain('<rights>CC0</rights>');
    expect(min).toContain('<text>la</text>');
    expect(parseMusicXml(min)).toEqual(parseMusicXml(xml));
  });

  it('recognizes score fragments and rejects damaged ones', async () => {
    expect(hasScoreInFragment('#s4.abc')).toBe(true);
    expect(hasScoreInFragment('#section-2')).toBe(false);
    expect(hasScoreInFragment('')).toBe(false);
    await expect(decodeScore('#s4.%%%')).rejects.toMatchObject({ code: 'zip-invalid' });
    await expect(decodeScore('#other')).rejects.toMatchObject({ code: 'not-xml' });
  });

  it('asks for a new link when one comes from an earlier version', async () => {
    for (const old of ['#s1.AAAA', '#s2.AAAA', '#s3.AAAA']) {
      expect(hasScoreInFragment(old)).toBe(true);
      await expect(decodeScore(old)).rejects.toMatchObject({ code: 'link-old' });
    }
  });

  it('writes standard base64 without padding and reads it back', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    const text = toLinkBase64(bytes);
    expect(text).toMatch(/^[A-Za-z0-9+/]+$/);
    expect(Array.from(fromLinkBase64(text))).toEqual(Array.from(bytes));
  });

  it('replaces any existing fragment and keeps the query', () => {
    expect(buildScoreLink('https://x.example/chorus/?lang=es#old', 's1.Q')).toBe('https://x.example/chorus/?lang=es#s1.Q');
  });
});

describe('share message', () => {
  it('puts a readable title in the link without touching the score after #', () => {
    expect(titleSlug('Ave Verum Corpus (K. 618)')).toBe('ave-verum-corpus-k-618');
    expect(titleSlug('Ó Jesus, alegria dos homens')).toBe('o-jesus-alegria-dos-homens');
    expect(buildScoreLink('https://x.example/chorus/', 's1.Q', 'Ave Verum')).toBe('https://x.example/chorus/?title=ave-verum#s1.Q');
    expect(buildScoreLink('https://x.example/chorus/', 's1.Q', '***')).toBe('https://x.example/chorus/#s1.Q');
  });

  it('starts with the piece in WhatsApp bold, then the link, then the composer', () => {
    expect(shareMessage('Ave Verum Corpus', 'William Byrd', 'https://l', 'Ensaio no Chorus')).toBe('*Ave Verum Corpus*\nWilliam Byrd · Ensaio no Chorus\nhttps://l');
    expect(shareMessage('Ave *Verum*', '', 'https://l', 'Rehearse in Chorus')).toBe('*Ave Verum*\nRehearse in Chorus\nhttps://l');
    expect(shareMessage('', '', 'https://l', 'Lead')).toBe('Lead\nhttps://l');
  });
});

describe('links for long scores', () => {
  it('drops sizes, colours, fonts and MIDI set-up, keeping the program and the music', () => {
    const xml = `<?xml version="1.0"?><score-partwise version="4.0">
      <part-list><score-part id="P1"><part-name print-object="no">Piano</part-name><part-name-display><display-text>Pno.</display-text></part-name-display>
      <score-instrument id="P1-I1"><instrument-name>Piano</instrument-name></score-instrument>
      <midi-instrument id="P1-I1"><midi-channel>1</midi-channel><midi-program>1</midi-program><volume>78</volume><pan>0</pan></midi-instrument></score-part></part-list>
      <part id="P1"><measure number="1" width="321"><direction placement="above"><direction-type><words font-size="12" font-weight="bold" color="#000000">dolce</words></direction-type></direction>
        <note color="#FF0000"><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><instrument id="P1-I1"/><stem>up</stem></note></measure></part></score-partwise>`;
    const min = minifyMusicXml(xml);
    expect(min).not.toMatch(/color=|font-|width=|midi-channel|<volume|<pan|score-instrument|<instrument |part-name-display/);
    expect(min).toMatch(/<midi-program>1<\/midi-program>/);
    expect(min).toMatch(/<stem>up<\/stem>/);
    expect(min).toMatch(/placement="above"/);
    expect(min).toMatch(/<score-part id="P1">/);
    expect(parseMusicXml(min)).toEqual(parseMusicXml(xml));
  });

  it('keeps only the chosen parts', () => {
    const xml = keepParts(satb, ['PS', 'PT']);
    const parts = parseMusicXml(xml).parts.map((p) => p.id);
    const all = parseMusicXml(satb).parts.map((p) => p.id);
    expect(all.length).toBeGreaterThan(2);
    expect(parts).toEqual(['PS', 'PT']);
  });

  it('names the parts of a partial link after the title', () => {
    expect(shareMessage('Ave Verum', 'Mozart', 'https://x/#s1.Q', 'Ensaie', 'Soprano e Contralto')).toBe('*Ave Verum* — Soprano e Contralto\nMozart · Ensaie\nhttps://x/#s1.Q');
    expect(shareMessage('Ave Verum', '', 'L', 'Ensaie')).toBe('*Ave Verum*\nEnsaie\nL');
  });
});

describe('the message around the link', () => {
  it('puts the link last, after a short line saying to open the whole message when it will fold', () => {
    const long = 'https://x/#s4.' + 'A'.repeat(700);
    const message = shareMessage('Ave', 'Mozart', long, 'Ensaio', '', 'Toque em *Ler mais* e depois no link azul ↓');
    expect(message.split('\n')).toEqual(['*Ave*', 'Mozart · Ensaio', 'Toque em *Ler mais* e depois no link azul ↓', long]);
    expect(message.endsWith(long)).toBe(true);
    expect(shareMessage('Ave', 'Mozart', 'https://x/#s4.AB', 'Ensaio', '', 'Ler mais')).not.toContain('Ler mais');
  });
});

describe('links with only some parts', () => {
  const full = readFileSync('tests/fixtures/satb-piano-violin.musicxml', 'utf8');
  // The rit. in the middle of measure 3 instead of at its start.
  const midRit = full.replace(
    /(<measure number="3">\n)(<direction placement="above"><direction-type><words>rit\.<\/words><\/direction-type><sound tempo="60"\/><\/direction>\n)(<note>.*?<\/note>\n)/,
    '$1$3$2',
  );
  const tempos = (xml: string) => parseMusicXml(xml).tempoMap.map((t) => `${t.at.n}/${t.at.d}@${t.bpm}`);

  it('keep the tempo marks that only the parts left out carried', async () => {
    for (const xml of [full, midRit]) {
      const piano = keepParts(xml, ['PPNO']);
      expect(tempos(piano)).toEqual(tempos(xml));
      expect(buildTimeline(parseMusicXml(piano)).durationMs).toBeCloseTo(buildTimeline(parseMusicXml(xml)).durationMs, 3);
      const link = await encodeScore(piano, { id: 'x', total: 6, parts: [5] });
      expect(tempos((await decodeScore('#' + link)).xml)).toEqual(tempos(xml));
    }
    expect(tempos(midRit)).toContain('5/2@60');
    // Parts that already carry them get no second copy.
    expect(keepParts(full, ['PS', 'PPNO']).match(/tempo="72"/g)).toHaveLength(1);
  });
});

describe('links WhatsApp leaves whole', () => {
  it('have no _, * or ~ anywhere, title included', async () => {
    const xml = readFileSync(('tests/fixtures/satb-piano-violin.musicxml'), 'utf8');
    const link = buildScoreLink('https://lucasbellinaso.github.io/chorus/', await encodeScore(xml), '*Baba_Yetu* ~ vozes e solos');
    expect(link).not.toMatch(/[_*~]/);
    expect(link.slice(-1)).toMatch(/[A-Za-z0-9+/]/);
    expect(parseMusicXml((await decodeScore(new URL(link).hash)).xml)).toEqual(parseMusicXml(xml));
  });

  it('reads + and / sent as %2B and %2F', async () => {
    const bytes = new Uint8Array([251, 255, 254, 63, 62]);
    expect(toLinkBase64(bytes)).toMatch(/[+/]/);
    const xml = readFileSync(('tests/fixtures/satb-synthetic.musicxml'), 'utf8');
    const link = await encodeScore(xml);
    expect(link).toMatch(/[+/]/);
    expect(await decodeScore('#' + link.replace(/\+/g, '%2B').replace(/\//g, '%2F'))).toEqual(await decodeScore('#' + link));
  });
});

describe('links that arrive changed or cut', () => {
  const big = readFileSync('tests/fixtures/satb-synthetic-32bars.musicxml', 'utf8');

  it('says a cut link was cut, wherever it was cut', async () => {
    const payload = await encodeScore(big);
    for (const keep of [0.5, 0.8]) {
      const at = Math.floor(payload.length * keep);
      for (const end of [at, at - (at % 4), at - (at % 4) + 1]) {
        await expect(decodeScore('#' + payload.slice(0, end))).rejects.toMatchObject({ code: 'link-cut' });
      }
    }
  });

  it('reads a link whose + became spaces, or that got line breaks or escapes', async () => {
    const payload = await encodeScore(big);
    const link = await decodeScore('#' + payload);
    expect(await decodeScore('#' + payload.replace(/\+/g, ' '))).toEqual(link);
    expect(await decodeScore('#' + payload.replace(/(.{50})/g, '$1\n'))).toEqual(link);
    expect(await decodeScore('#' + encodeURIComponent(payload))).toEqual(link);
  });

  it('keeps the link ending before WhatsApp on Android stops making it clickable', () => {
    expect(MAX_LINK_END).toBeLessThan(4000);
    const message = shareMessage('Ave', 'Mozart', 'https://x/#s4.ABC', 'Ensaio');
    expect(linkEnd(message, 'https://x/#s4.ABC')).toBe('*Ave*\nMozart · Ensaio\nhttps://x/#s4.ABC'.length);
  });
});

describe('read more hint', () => {
  it('asks to open the whole message only when the link is long', () => {
    const hint = 'Toque em *Ler mais* antes de abrir o link.';
    expect(shareMessage('Ave', '', 'https://x/#s4.' + 'A'.repeat(100), 'Ensaio:', '', hint)).not.toContain('Ler mais');
    const long = shareMessage('Ave', 'Mozart', 'https://x/#s4.' + 'A'.repeat(5000), 'Ensaio', '', hint);
    expect(long.split('\n')).toEqual(['*Ave*', 'Mozart · Ensaio', hint, expect.stringMatching(/^https:/)]);
  });
});

describe('links of one piece with different parts', () => {
  const xml = readFileSync('tests/fixtures/satb-piano-violin.musicxml', 'utf8');
  const all = parseMusicXml(xml).parts.map((p) => p.id);
  const id = pieceIdFor(xml);
  const linkOf = async (places: number[]) =>
    decodeScore('#' + (await encodeScore(keepParts(xml, places.map((i) => all[i]!)), { id, total: all.length, parts: places })));

  it('carry the piece and the places of their parts', async () => {
    const voices = await linkOf([0, 1, 2, 3]);
    expect(voices.piece).toEqual({ id, total: all.length, parts: [0, 1, 2, 3] });
    expect(parseMusicXml(voices.xml).parts.map((p) => p.id)).toEqual(['P1', 'P2', 'P3', 'P4']);
    const piano = await linkOf([5]);
    expect(parseMusicXml(piano.xml).parts.map((p) => p.id)).toEqual(['P6']);
  });

  it('join into one score, each part once and in the piece\'s order', async () => {
    const lower = await linkOf([2, 3, 5]);
    const upper = await linkOf([0, 1, 3]);
    const joined = joinParts(lower as Required<typeof lower>, upper as Required<typeof upper>);
    expect(joined.piece.parts).toEqual([0, 1, 2, 3, 5]);
    const score = parseMusicXml(joined.xml);
    expect(score.parts.map((p) => p.id)).toEqual(['P1', 'P2', 'P3', 'P4', 'P6']);
    const whole = parseMusicXml(xml);
    expect(score.parts.map((p) => p.name)).toEqual([0, 1, 2, 3, 5].map((i) => whole.parts[i]!.name));
    // The soprano's notes come through unchanged, only under its new id.
    const notes = (sc: typeof score, id: string) => sc.events.filter((e) => e.partId === id).map((e) => JSON.stringify({ ...e, id: '', partId: '' }));
    expect(notes(score, 'P1')).toEqual(notes(whole, whole.parts[0]!.id));
  });

  it('cost only a few characters more', async () => {
    const plain = await encodeScore(keepParts(xml, [all[0]!]));
    const named = await encodeScore(keepParts(xml, [all[0]!]), { id, total: all.length, parts: [0] });
    expect(named.length - plain.length).toBeLessThan(20);
  });
});
