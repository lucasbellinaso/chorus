import { describe, expect, it } from 'vitest';
import { isVoiceOn, toggleVoice } from '../src/ui/voice-select';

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
