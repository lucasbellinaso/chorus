import { describe, expect, it } from 'vitest';
import { clearPreferences, loadPreferences, matchVoice, savePreferences } from '../src/ui/preferences';

const parts = (...names: string[]) => names.map((name, i) => ({ id: `P${i + 1}`, name }));

class FakeStorage {
  private data = new Map<string, string>();
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
}

describe('voice preferred across songs', () => {
  it('finds the same voice in another score, whatever its spelling', () => {
    expect(matchVoice(parts('Soprano', 'Alto', 'Tenore', 'Basso'), { kind: 'tenor', name: 'Tenor' })).toBe('P3');
    expect(matchVoice(parts('Soprano', 'Contralto', 'Tenor', 'Baixo'), { kind: 'alto', name: 'Alto' })).toBe('P2');
  });

  it('keeps the division when the score divides the voice, else the first', () => {
    const divided = parts('Soprano', 'Alto', 'Tenor 1', 'Tenor 2', 'Bass');
    expect(matchVoice(divided, { kind: 'tenor', name: 'Tenor 2' })).toBe('P4');
    expect(matchVoice(divided, { kind: 'tenor', name: 'Tenor II' })).toBe('P4');
    expect(matchVoice(divided, { kind: 'tenor', name: 'Tenor' })).toBe('P3');
    expect(matchVoice(parts('Soprano', 'Tenor'), { kind: 'tenor', name: 'Tenor 2' })).toBe('P2');
  });

  it('chooses nothing when the score has no such voice', () => {
    expect(matchVoice(parts('Soprano', 'Alto'), { kind: 'bass', name: 'Bass' })).toBeUndefined();
    expect(matchVoice(parts('Melodia', 'Alto'), { kind: null, name: 'Solo' })).toBeUndefined();
    expect(matchVoice(parts('Melodia', 'Solo'), { kind: null, name: 'solo' })).toBe('P2');
    expect(matchVoice(parts('Soprano'), undefined)).toBeUndefined();
  });
});

describe('stored preferences', () => {
  it('merges changes and survives reading back', () => {
    const storage = new FakeStorage();
    savePreferences({ mode: 'only' }, storage);
    savePreferences({ instrumentsOn: false, noteNames: true, metronome: { on: true } }, storage);
    expect(loadPreferences(storage)).toEqual({ mode: 'only', instrumentsOn: false, noteNames: true, metronome: { on: true } });
  });

  it('starts over with Restaurar padrões and ignores junk', () => {
    const storage = new FakeStorage();
    savePreferences({ mode: 'only' }, storage);
    clearPreferences(storage);
    expect(loadPreferences(storage)).toEqual({});
    storage.setItem('chorus.preferences', '{not json');
    expect(loadPreferences(storage)).toEqual({});
  });
});
