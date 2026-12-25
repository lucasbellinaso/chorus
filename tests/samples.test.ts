import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SAMPLE_SETS, SAMPLE_STEP, kindsFor, noteFileName, notesToLoad, sampleKindFor, type SampleKind } from '../src/audio/samples';
import type { Part } from '../src/model/score';

const part = (kind: Part['kind'], family?: Part['family']): Part => ({ id: 'P', name: 'P', abbreviation: '', voiceRole: 'other', kind, family });

describe('recorded sounds', () => {
  it('names files like the generated samples', () => {
    expect(noteFileName(69)).toBe('A4');
    expect(noteFileName(61)).toBe('Db4');
    expect(noteFileName(21)).toBe('A0');
  });

  it('plays voices with the choir, the chosen voice with the piano, and accompaniment by family', () => {
    expect(sampleKindFor(part('voice'), 'normal')).toBe('choir');
    expect(sampleKindFor(part('voice'), 'background')).toBe('choir');
    expect(sampleKindFor(part('voice'), 'lead')).toBe('clarinet');
    expect(sampleKindFor(part('instrument', 'organ'), 'normal')).toBe('organ');
    expect(sampleKindFor(part('instrument', 'strings'), 'lead')).toBe('strings');
    expect(sampleKindFor(part('instrument', 'other'), 'normal')).toBe('piano');
    expect(kindsFor([part('voice')]).sort()).toEqual(['choir', 'clarinet']);
  });

  it('downloads only the files around the piece range', () => {
    expect(notesToLoad('choir', 55, 67)).toEqual([54, 57, 60, 63, 66, 69]);
    expect(notesToLoad('choir', 20, 25)).toEqual([36]); // below the set: its lowest file
    expect(notesToLoad('choir', 100, 110)).toEqual([84]);
  });

  it('has every file it may ask for', () => {
    for (const [kind, set] of Object.entries(SAMPLE_SETS) as Array<[SampleKind, { low: number; high: number }]>) {
      for (let n = set.low; n <= set.high; n += SAMPLE_STEP) expect(existsSync(`public/samples/${kind}/${noteFileName(n)}.mp3`), `${kind} ${noteFileName(n)}`).toBe(true);
    }
  });
});
