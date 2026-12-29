import { describe, expect, it } from 'vitest';
import { buildPitchResultLink, readPitchResultLink } from '../src/share/pitch-game-result';
import { PITCH_GAME_PATH, PitchGame } from '../src/tuner/pitch-game';

describe('shareable pitch game result', () => {
  it('encodes score and opens the game, not the score of a previous session', () => {
    const link = new URL(buildPitchResultLink('https://example.test/chorus/?score=old.xml#old', 7, 10));
    expect(link.pathname).toBe('/chorus/');
    expect(link.hash).toBe('');
    expect(link.searchParams.get('score')).toBe(PITCH_GAME_PATH);
    expect(link.searchParams.get('tuner')).toBe('1');
    expect(readPitchResultLink(link.search)).toEqual({ score: 7, total: 10 });
    const recipientGame = new PitchGame([{ eventId: 'a', startMs: 0, endMs: 4000 }]);
    expect(recipientGame.score).toBe(0);
    expect(recipientGame.started).toBe(false);
  });
  it('supports zero points and rejects out-of-range or unrelated result links', () => {
    expect(readPitchResultLink(new URL(buildPitchResultLink('https://example.test/', 0, 10)).search)).toEqual({ score: 0, total: 10 });
    expect(readPitchResultLink('?score=other.xml&gameResult=9-10')).toBeUndefined();
    expect(readPitchResultLink('?score=' + PITCH_GAME_PATH + '&gameResult=11-10')).toBeUndefined();
    expect(readPitchResultLink('?score=' + PITCH_GAME_PATH + '&gameResult=1-0')).toBeUndefined();
    expect(() => buildPitchResultLink('https://example.test/', -1, 10)).toThrow(RangeError);
  });
});
