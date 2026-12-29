// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMusicXml } from '../src/import';
import { buildTimeline } from '../src/timeline/timeline';
import { PitchGame, gameFeedback, PITCH_GAME_PATH, GAME_LISTEN_MS } from '../src/tuner/pitch-game';
import { withGameCups, CUP_MARKER } from '../src/notation/game-cups';
import { withNoteNames } from '../src/notation/note-names';

const notes = [{ eventId: 'a', startMs: 0, endMs: 4000 }, { eventId: 'b', startMs: 4000, endMs: 8000 }];
function samples(game: PitchGame, from: number, to: number, id = 'a', good = true) {
  for (let ms = from; ms <= to; ms += 50) game.sample(ms, id, good);
}

describe('pitch challenge', () => {
  it('contains exactly ten different-target whole notes, four seconds per measure', () => {
    const xml = readFileSync('public/' + PITCH_GAME_PATH, 'utf8');
    const score = parseMusicXml(xml);
    const timeline = buildTimeline(score);
    expect(score.warnings).toEqual([]);
    expect(score.parts[0]?.kind).toBe('voice');
    expect(timeline.notes).toHaveLength(10);
    expect(timeline.measures).toHaveLength(10);
    expect(timeline.durationMs).toBe(40000);
    expect(new Set(timeline.notes.map(n => n.midi)).size).toBeGreaterThanOrEqual(5);
    timeline.notes.forEach((note, i) => {
      expect(note.startMs).toBe(i * 4000);
      expect(note.endMs - note.startMs).toBe(4000);
    });
    const decorated = withGameCups(withNoteNames(xml, score, 'pt'));
    expect(decorated.split(CUP_MARKER)).toHaveLength(11);
    expect(buildTimeline(parseMusicXml(decorated)).notes).toEqual(timeline.notes);
  });
  it('excludes the cue and awards only after strictly more than two continuous seconds', () => {
    const game = new PitchGame(notes);
    game.begin();
    samples(game, 0, GAME_LISTEN_MS - 50);
    expect(game.progress('a')).toBe(0);
    samples(game, GAME_LISTEN_MS, GAME_LISTEN_MS + 2000);
    expect(game.score).toBe(0);
    expect(game.progress('a')).toBeCloseTo(0.999);
    game.sample(GAME_LISTEN_MS + 2050, 'a', true);
    expect(game.score).toBe(1);
    expect(game.progress('a')).toBe(1);
    game.sample(3500, 'a', false);
    expect(game.score).toBe(1); // already-broken glass stays broken
    game.finish();
    expect(game.cups.get('b')).toBe('missed');
    game.begin();
    expect(game.score).toBe(0);
    expect(game.progress('a')).toBe(0);
  });
  it('resets immediately if pitch leaves the green region, and does not combine two shorter streaks', () => {
    const game = new PitchGame(notes);
    game.begin();
    samples(game, 1200, 2350);
    expect(game.progress('a')).toBeGreaterThan(0.5);
    game.sample(2400, 'a', false);
    expect(game.progress('a')).toBe(0);
    samples(game, 2450, 3950);
    expect(game.score).toBe(0);
    game.sample(4000, 'b', true);
    expect(game.cups.get('a')).toBe('missed');
    expect(game.progress('b')).toBe(0);
  });
  it('resets after missing frames, pauses or non-monotonic clock; never awards from a stale sample', () => {
    const game = new PitchGame(notes);
    game.begin();
    samples(game, 1200, 1800);
    game.sample(2100, 'a', true);
    expect(game.progress('a')).toBe(0);
    samples(game, 2150, 2450);
    game.interrupt();
    expect(game.progress('a')).toBe(0);
    samples(game, 2500, 2700);
    game.sample(2650, 'a', true);
    expect(game.progress('a')).toBe(0);
  });
  it('gives encouraging result messages at the four score tiers', () => {
    expect([0, 5, 8, 10].map(s => gameFeedback(s, 10))).toEqual(['game.practice', 'game.good', 'game.great', 'game.perfect']);
  });
});
