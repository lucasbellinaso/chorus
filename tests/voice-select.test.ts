import { describe, expect, it } from 'vitest';
import { voiceInitials, voiceKind, displayPartName, voiceColumns, shortPartName, emphasizedPartIds, isVoiceOn, leadVoices, modeAfterVoiceTap, shownPartIds, toggleMode, toggleVoice, voiceMix, type VoiceMode } from '../src/ui/voice-select';

const all = ['S', 'A', 'T', 'B'];

describe('choosing voices', () => {
  it('turns each tapped voice on or off, keeping score order', () => {
    expect(toggleVoice([], 'T', all)).toEqual(['T']);
    expect(toggleVoice(['T'], 'S', all)).toEqual(['S', 'T']);
    expect(toggleVoice(['S', 'T'], 'T', all)).toEqual(['S']);
    expect(toggleVoice(['S'], 'S', all)).toEqual([]);
    expect(toggleVoice(['S', 'A', 'T'], 'B', all)).toEqual(['S', 'A', 'T', 'B']);
  });

  it('shows a voice as on only when it was chosen', () => {
    expect(isVoiceOn([], 'S')).toBe(false);
    expect(isVoiceOn(['T'], 'T')).toBe(true);
    expect(isVoiceOn(['T'], 'S')).toBe(false);
  });
});

describe('voice names in the app language', () => {
  const pt = { soprano: 'Soprano', mezzo: 'Mezzo', alto: 'Contralto', tenor: 'Tenor', baritone: 'Barítono', bass: 'Baixo' } as const;
  const name = (n: string) => displayPartName(n, (k) => pt[k]);
  it('translates common voice names and keeps their numbering', () => {
    expect(name('Alto')).toBe('Contralto');
    expect(name('Bass')).toBe('Baixo');
    expect(name('Baritone')).toBe('Barítono');
    expect(name('Soprano II')).toBe('Soprano II');
    expect(name('Bass 2')).toBe('Baixo 2');
    expect(name('Mezzo-soprano')).toBe('Mezzo');
  });
  it('leaves other names as written', () => {
    expect(name('S1')).toBe('S1');
    expect(name('Solo')).toBe('Solo');
    expect(name('Altus')).toBe('Altus');
  });
  it('puts up to four voices on one row and more on two balanced rows', () => {
    expect([1, 4, 5, 6, 8].map(voiceColumns)).toEqual([1, 4, 3, 3, 4]);
  });
});

describe('short voice names', () => {
  it('shortens long words only, never to one letter', () => {
    expect(shortPartName('Soprano')).toBe('Sopr.');
    expect(shortPartName('Contralto')).toBe('Contr.');
    expect(shortPartName('Soprano I')).toBe('Sopr. I');
    expect(shortPartName('Tenor')).toBe('Tenor');
    expect(shortPartName('Baixo')).toBe('Baixo');
    expect(shortPartName('Barítono')).toBe('Barít.');
  });
});

describe('voice modes: sound and score', () => {
  const base = { voiceIds: ['S', 'A', 'T', 'B'], instrumentIds: ['Vn', 'Pno'], selected: [] as string[], mode: 'none' as VoiceMode, instrumentsOn: true };

  it('plays and draws everything alike with no voice chosen, whatever the mode', () => {
    for (const mode of ['none', 'highlight', 'only'] as const) {
      const choice = { ...base, mode };
      expect(shownPartIds(choice)).toBeNull();
      expect(emphasizedPartIds(choice)).toBeNull();
      expect(leadVoices(choice)).toEqual([]);
      expect(Object.values(voiceMix(choice)).every((m) => !m.mute && m.gain === 0.8)).toBe(true);
    }
  });

  it('turns on "highlight" with the first voice chosen, and the mode buttons switch each other off', () => {
    expect(modeAfterVoiceTap([], ['T'], 'none')).toBe('highlight');
    expect(modeAfterVoiceTap(['T'], ['T', 'B'], 'none')).toBe('none');
    expect(modeAfterVoiceTap(['T'], [], 'only')).toBe('none');
    expect(modeAfterVoiceTap([], ['T'], 'none')).toBe('highlight');
    expect(modeAfterVoiceTap(['T'], ['T', 'B'], 'only')).toBe('only');
    expect(toggleMode('highlight', 'only')).toBe('only');
    expect(toggleMode('only', 'only')).toBe('none');
  });

  it('"highlight" brings the chosen voice forward and keeps every staff, the others dimmed', () => {
    const choice = { ...base, selected: ['T'], mode: 'highlight' as const };
    expect(shownPartIds(choice)).toBeNull();
    expect(emphasizedPartIds(choice)).toEqual(['T', 'Vn', 'Pno']);
    expect(leadVoices(choice)).toEqual(['T']);
    const mix = voiceMix(choice);
    expect(mix.T).toEqual({ gain: 1, mute: false });
    expect(mix.S).toEqual({ gain: 0.3, mute: false });
    expect(mix.Pno).toEqual({ gain: 0.3, mute: false }); // accompaniment as soft as the other voices
  });

  it('mutes the instruments with their button, whatever the mode', () => {
    expect(voiceMix({ ...base, instrumentsOn: false }).Pno).toEqual({ gain: 0.8, mute: true });
    expect(voiceMix({ ...base, selected: ['T'], mode: 'highlight', instrumentsOn: false }).Vn).toEqual({ gain: 0.3, mute: true });
    expect(voiceMix(base).Vn).toEqual({ gain: 0.8, mute: false });
  });

  it('"only" draws only the chosen voice and silences the other voices, leaving the instruments playing', () => {
    const choice = { ...base, selected: ['T'], mode: 'only' as const };
    expect(shownPartIds(choice)).toEqual(['T']);
    expect(emphasizedPartIds(choice)).toBeNull();
    const mix = voiceMix(choice);
    expect(mix.T!.mute).toBe(false);
    expect(['S', 'A', 'B'].every((id) => mix[id]!.mute)).toBe(true);
    expect(mix.Vn).toEqual({ gain: 0.8, mute: false }); // the accompaniment left keeps its level
  });

  it('with a voice chosen and both modes off, all voices sound and show alike', () => {
    const choice = { ...base, selected: ['T'], mode: 'none' as const };
    expect(shownPartIds(choice)).toBeNull();
    expect(leadVoices(choice)).toEqual([]);
    expect(voiceMix(choice).S).toEqual({ gain: 0.8, mute: false });
  });

  it('puts the chosen voices and the instruments that are on in the PDF', () => {
    expect(shownPartIds({ ...base, selected: ['T'], mode: 'highlight' }, true)).toEqual(['T', 'Vn', 'Pno']);
    expect(shownPartIds({ ...base, selected: ['T'], mode: 'only' }, true)).toEqual(['T', 'Vn', 'Pno']);
    expect(shownPartIds({ ...base, selected: ['T'], instrumentsOn: false }, true)).toEqual(['T']);
    expect(shownPartIds(base, true)).toBeNull();
  });

  it('hides the instruments when their button is off', () => {
    expect(shownPartIds({ ...base, instrumentsOn: false })).toEqual(['S', 'A', 'T', 'B']);
  });
});

describe('voiceInitials', () => {
  const of = (...labels: string[]) => voiceInitials(labels.map((label) => ({ label, kind: voiceKind(label) })));
  it('uses the first letter of each voice', () => {
    expect(of('Soprano', 'Contralto', 'Tenor', 'Baixo')).toEqual(['S', 'C', 'T', 'B']);
  });
  it('keeps the number of a divided voice', () => {
    expect(of('Soprano 1', 'Soprano 2', 'Contralto', 'Tenor II')).toEqual(['S1', 'S2', 'C', 'TII']);
  });
  it('gives the baritone two letters beside the bass', () => {
    expect(of('Soprano', 'Contralto', 'Tenor', 'Barítono', 'Baixo')).toEqual(['S', 'C', 'T', 'Br', 'B']);
  });
  it('gives two letters to every name in a clash with no choir voice', () => {
    expect(of('Mezzo', 'Melodia')).toEqual(['Mz', 'Ml']);
  });
});
