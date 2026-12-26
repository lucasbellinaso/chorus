import { describe, expect, it } from 'vitest';
import { compactPartName, voiceInitials, displayPartName, voiceColumns, shortPartName, emphasizedPartIds, isVoiceOn, leadVoices, modeAfterVoiceTap, shownPartIds, toggleMode, toggleVoice, voiceMix, type VoiceMode } from '../src/ui/voice-select';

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

  it('plays every voice alike, instruments softer, with no voice chosen, whatever the mode', () => {
    for (const mode of ['none', 'highlight', 'only'] as const) {
      const choice = { ...base, mode };
      expect(shownPartIds(choice)).toBeNull();
      expect(emphasizedPartIds(choice)).toBeNull();
      expect(leadVoices(choice)).toEqual([]);
      const mix = voiceMix(choice);
      expect(['S', 'A', 'T', 'B'].every((id) => !mix[id]!.mute && mix[id]!.gain === 0.8)).toBe(true);
      expect(['Vn', 'Pno'].every((id) => !mix[id]!.mute && mix[id]!.gain === 0.52)).toBe(true); // 65 % of a voice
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
    expect(voiceMix({ ...base, instrumentsOn: false }).Pno).toEqual({ gain: 0.52, mute: true });
    expect(voiceMix({ ...base, selected: ['T'], mode: 'highlight', instrumentsOn: false }).Vn).toEqual({ gain: 0.3, mute: true });
    expect(voiceMix(base).Vn).toEqual({ gain: 0.52, mute: false });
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

  it('"only" with "Ouvir outras vozes" still draws only the chosen voice but sounds like "highlight"', () => {
    const choice = { ...base, selected: ['T'], mode: 'only' as const, hearOthers: true };
    expect(shownPartIds(choice)).toEqual(['T']);
    expect(leadVoices(choice)).toEqual(['T']);
    expect(voiceMix(choice)).toEqual(voiceMix({ ...choice, mode: 'highlight' }));
    expect(voiceMix(choice).S).toEqual({ gain: 0.3, mute: false });
    expect(voiceMix(choice).Vn).toEqual({ gain: 0.3, mute: false });
    // It changes nothing in the other modes.
    expect(voiceMix({ ...choice, mode: 'highlight' })).toEqual(voiceMix({ ...choice, mode: 'highlight', hearOthers: false }));
    expect(voiceMix({ ...base, hearOthers: true })).toEqual(voiceMix(base));
  });

  it('with a voice chosen and both modes off, all voices sound and show alike', () => {
    const choice = { ...base, selected: ['T'], mode: 'none' as const };
    expect(shownPartIds(choice)).toBeNull();
    expect(leadVoices(choice)).toEqual([]);
    expect(voiceMix(choice).S).toEqual({ gain: 0.8, mute: false });
  });

  it('draws (and puts in the PDF) every voice with Destacar, and the instruments when on', () => {
    // The PDF is what the screen shows, as Lucas asked.
    expect(shownPartIds({ ...base, selected: ['T'], mode: 'highlight' })).toBeNull();
    expect(shownPartIds({ ...base, selected: ['T'], mode: 'only' })).toEqual(['T']);
    expect(shownPartIds({ ...base, selected: ['T'], instrumentsOn: false })).toEqual(['S', 'A', 'T', 'B']);
    expect(shownPartIds(base)).toBeNull();
  });

  it('hides the instruments when their button is off', () => {
    expect(shownPartIds({ ...base, instrumentsOn: false })).toEqual(['S', 'A', 'T', 'B']);
  });
});

describe('voiceInitials', () => {
  it('uses S, A, T, B for the choir voices, A also for contralto', () => {
    expect(voiceInitials(['Soprano', 'Alto', 'Tenor', 'Bass'])).toEqual(['S', 'A', 'T', 'B']);
    expect(voiceInitials(['Soprano', 'Contralto', 'Tenor', 'Baixo'])).toEqual(['S', 'A', 'T', 'B']);
  });
  it('keeps the number of a divided voice', () => {
    expect(voiceInitials(['Soprano 1', 'Soprano 2', 'Alto', 'Tenor II'])).toEqual(['S1', 'S2', 'A', 'TII']);
  });
  it('gives the baritone and the mezzo two letters', () => {
    expect(voiceInitials(['Soprano', 'Mezzo-soprano', 'Barítono', 'Baixo'])).toEqual(['S', 'Mz', 'Br', 'B']);
  });
  it('gives other names a letter, two where they clash', () => {
    expect(voiceInitials(['Melodia', 'Soprano', 'Solo'])).toEqual(['M', 'S', 'Sl']);
    expect(voiceInitials(['Melodia', 'Marcha'])).toEqual(['Ml', 'Mr']);
  });
});

describe('instrument settings', () => {
  const base = { voiceIds: ['S', 'A', 'T', 'B'], instrumentIds: ['Vn', 'Pno'], selected: ['T'], mode: 'only' as VoiceMode, instrumentsOn: true };

  it('shows an instrument set to show, even with Só a minha voz', () => {
    expect(shownPartIds(base)).toEqual(['T']);
    expect(shownPartIds({ ...base, instrumentSettings: { Pno: { show: true } } })).toEqual(['T', 'Pno']);
    expect(shownPartIds({ ...base, mode: 'none', selected: [], instrumentSettings: { Vn: { show: false } } })).toEqual(['S', 'A', 'T', 'B', 'Pno']);
    expect(shownPartIds({ ...base, instrumentsOn: false, instrumentSettings: { Pno: { show: true } } })).toEqual(['T']);
  });

  it('puts in the PDF what the settings show', () => {
    expect(shownPartIds({ ...base, instrumentSettings: { Pno: { show: true }, Vn: { show: false } } })).toEqual(['T', 'Pno']);
  });

  it('plays each instrument at its own volume, or not at all', () => {
    const mix = voiceMix({ ...base, mode: 'highlight', instrumentSettings: { Pno: { gain: 0.7 }, Vn: { play: false } } });
    expect(mix.Pno).toEqual({ gain: 0.7, mute: false });
    expect(mix.Vn).toEqual({ gain: 0.3, mute: true });
    expect(voiceMix({ ...base, instrumentsOn: false, instrumentSettings: { Pno: { play: true } } }).Pno!.mute).toBe(true);
  });
});

describe('compactPartName', () => {
  it('shortens soloist and paired voice names', () => {
    expect(compactPartName('Solista — soprano/contralto')).toBe('Solo S/C');
    expect(compactPartName('Solista — tenor/barítono')).toBe('Solo T/Br');
    expect(compactPartName('Soprano')).toBe('Sopr.');
    expect(compactPartName('Contralto')).toBe('Contr.');
  });
});
