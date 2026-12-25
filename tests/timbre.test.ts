import { describe, expect, it } from 'vitest';
import { partSounds } from '../src/audio/timbre';
import { noteVelocity, sampleLevelDb, voiceSound } from '../src/audio/tone-backend';
import type { Part } from '../src/model/score';

const part = (id: string, kind: Part['kind'] = 'voice', family?: Part['family']): Part => ({ id, name: id, abbreviation: '', voiceRole: 'other', kind, family });

describe('part sounds while rehearsing', () => {
  const parts = [part('S'), part('A'), part('T'), part('B'), part('Pno', 'instrument', 'piano')];

  it('keeps every usual sound when no voice is chosen', () => {
    expect(Object.values(partSounds(parts, [])).every((s) => s.timbre === 'normal' && s.pan === 0)).toBe(true);
  });

  it('gives chosen voices the lead sound and leaves the accompaniment as it is', () => {
    const sounds = partSounds(parts, ['T', 'B']);
    expect(sounds.T).toEqual({ timbre: 'lead', pan: 0 });
    expect(sounds.B).toEqual({ timbre: 'lead', pan: 0 });
    expect(sounds.S!.timbre).toBe('background');
    expect(sounds.A!.timbre).toBe('background');
    expect(sounds.S!.pan).toBe(-sounds.A!.pan);
    expect(sounds.Pno).toEqual({ timbre: 'normal', pan: 0 });
  });

  it('ignores a choice that names only instruments', () => {
    expect(partSounds(parts, ['Pno']).S!.timbre).toBe('normal');
  });

  it('makes the lead piano brighter and louder than an accompanying piano', () => {
    const lead = voiceSound(part('T'), 'lead');
    const accompaniment = voiceSound(part('Pno', 'instrument', 'piano'));
    const background = voiceSound(part('S'), 'background');
    expect(lead.envelope.attack).toBeLessThan(0.01);
    expect(lead.cutoff).toBeGreaterThan(accompaniment.cutoff);
    expect(lead.volume).toBeGreaterThan(accompaniment.volume);
    expect(background.volume).toBeLessThan(voiceSound(part('S')).volume);
    expect(background.cutoff).toBeLessThan(lead.cutoff);
  });
});

describe('sampleLevelDb', () => {
  const voice = { id: 'T', name: 'Tenor', kind: 'voice' } as Part;
  it('plays the highlighted voice at 70 % of full level', () => {
    expect(10 ** (sampleLevelDb(voice, 'lead', 'clarinet') / 20)).toBeCloseTo(0.7, 2);
  });
  it('keeps the other levels', () => {
    expect(sampleLevelDb(voice, 'background', 'choir')).toBe(-4);
    expect(sampleLevelDb({ ...voice, kind: 'instrument' } as Part, 'normal', 'piano')).toBe(-6);
  });
});

describe('noteVelocity', () => {
  it('plays mezzo-forte below full velocity so ff is louder, and never above 1', () => {
    expect(noteVelocity(0.68, 1)).toBe(0.68);
    expect(noteVelocity(0.68, 1.3)).toBeGreaterThan(0.68);
    expect(noteVelocity(0.68, 2)).toBe(1);
  });
});
