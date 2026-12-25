import { describe, expect, it } from 'vitest';
import { isVoiceOn, shownPartIds, toggleVoice, voiceMix } from '../src/ui/voice-select';

const all = ['S', 'A', 'T', 'B'];

describe('choosing voices', () => {
  it('shows every voice as chosen when all are ("Todas")', () => {
    expect(all.every((id) => isVoiceOn([], id))).toBe(true);
    expect(isVoiceOn(['T'], 'S')).toBe(false);
  });

  it('picks just the tapped voice when coming from all', () => {
    expect(toggleVoice([], 'T', all)).toEqual(['T']);
  });

  it('adds and removes voices, keeping score order', () => {
    expect(toggleVoice(['T'], 'S', all)).toEqual(['S', 'T']);
    expect(toggleVoice(['S', 'T'], 'T', all)).toEqual(['S']);
  });

  it('goes back to all when none or every voice is chosen', () => {
    expect(toggleVoice(['T'], 'T', all)).toEqual([]);
    expect(toggleVoice(['S', 'A', 'T'], 'B', all)).toEqual([]);
  });
});

describe('voice choice: sound and score', () => {
  const base = { voiceIds: ['S', 'A', 'T', 'B'], instrumentIds: ['Vn', 'Pno'], selected: [] as string[], onlyMine: false, instrumentsOn: true };

  it('plays and draws everything with "Todas"', () => {
    expect(shownPartIds(base)).toBeNull();
    expect(Object.values(voiceMix(base)).every((m) => !m.mute && m.gain === 0.8)).toBe(true);
  });

  it('brings a chosen voice forward and keeps every staff in the score', () => {
    const choice = { ...base, selected: ['T'] };
    expect(shownPartIds(choice)).toBeNull();
    const mix = voiceMix(choice);
    expect(mix.T).toEqual({ gain: 1, mute: false });
    expect(mix.S).toEqual({ gain: 0.3, mute: false });
  });

  it('"Só a minha voz" draws only the chosen voice and silences the other voices, leaving the instruments playing', () => {
    const choice = { ...base, selected: ['T'], onlyMine: true };
    expect(shownPartIds(choice)).toEqual(['T']);
    const mix = voiceMix(choice);
    expect(mix.T!.mute).toBe(false);
    expect(['S', 'A', 'B'].every((id) => mix[id]!.mute)).toBe(true);
    expect(mix.Vn).toBeUndefined(); // instruments follow only their own button
  });

  it('puts the chosen voices and the instruments that are on in the PDF', () => {
    expect(shownPartIds({ ...base, selected: ['T'] }, true)).toEqual(['T', 'Vn', 'Pno']);
    expect(shownPartIds({ ...base, selected: ['T'], onlyMine: true }, true)).toEqual(['T', 'Vn', 'Pno']);
    expect(shownPartIds({ ...base, selected: ['T'], instrumentsOn: false }, true)).toEqual(['T']);
  });

  it('hides the instruments when their button is off', () => {
    expect(shownPartIds({ ...base, instrumentsOn: false })).toEqual(['S', 'A', 'T', 'B']);
  });
});
