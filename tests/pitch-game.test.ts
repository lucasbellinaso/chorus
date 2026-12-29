// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMusicXml } from '../src/import';
import { buildTimeline } from '../src/timeline/timeline';
import { PitchGame, gameFeedback, PITCH_GAME_PATH, GAME_LISTEN_MS, GAME_GOAL_MS } from '../src/tuner/pitch-game';
import { createPitchGameMask } from '../src/ui/pitch-game-mask';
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
    const decorated = withNoteNames(xml, score, 'pt');
    expect(decorated).not.toContain('🍷');
    expect(buildTimeline(parseMusicXml(decorated)).notes).toEqual(timeline.notes);
  });
  it('excludes the note attack and awards only after at least 0.2 continuous seconds', () => {
    const game = new PitchGame(notes);
    game.begin();
    samples(game, 0, GAME_LISTEN_MS - 50);
    expect(game.progress('a')).toBe(0);
    expect(GAME_GOAL_MS).toBe(200);
    samples(game, GAME_LISTEN_MS, GAME_LISTEN_MS + 150);
    expect(game.score).toBe(0);
    expect(game.progress('a')).toBeCloseTo(0.75);
    game.sample(GAME_LISTEN_MS + 200, 'a', true);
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
    samples(game, 1200, 1350);
    expect(game.progress('a')).toBe(0.75);
    game.sample(1400, 'a', false);
    expect(game.progress('a')).toBe(0);
    samples(game, 1450, 1600);
    expect(game.score).toBe(0);
    game.sample(4000, 'b', true);
    expect(game.cups.get('a')).toBe('missed');
    expect(game.progress('b')).toBe(0);
  });
  it('resets after missing frames, pauses or non-monotonic clock; never awards from a stale sample', () => {
    const game = new PitchGame(notes);
    game.begin();
    samples(game, 1200, 1300);
    game.sample(1600, 'a', true);
    expect(game.progress('a')).toBe(0);
    samples(game, 1650, 1750);
    game.interrupt();
    expect(game.progress('a')).toBe(0);
    samples(game, 1800, 1900);
    game.sample(1850, 'a', true);
    expect(game.progress('a')).toBe(0);
  });
  it('gives encouraging result messages at the four score tiers', () => {
    expect([0, 5, 8, 10].map(s => gameFeedback(s, 10))).toEqual(['game.practice', 'game.good', 'game.great', 'game.perfect']);
  });
});

describe('viewport-local glass mask', () => {
  it('keeps a single glass for the complete four-second interval and replaces it only at the boundary', () => {
    const game = new PitchGame(notes);
    const mask = createPitchGameMask();
    game.begin();
    for (const ms of [0, 100, 1200, 2050, 3250, 3999]) {
      mask.update(game, ms);
      expect(mask.element.hidden).toBe(false);
      expect(mask.element.dataset.eventId).toBe('a');
      expect(game.noteAt(ms)?.startMs).toBe(0);
    }
    mask.update(game, 4000);
    expect(mask.element.dataset.eventId).toBe('b');
    expect(game.noteAt(4000)?.startMs).toBe(4000);
    expect(mask.element.querySelectorAll('.game-glass')).toHaveLength(1);
  });

  it('fills the short bar continuously, clears it immediately and shows the shards after winning', () => {
    const game = new PitchGame(notes);
    const mask = createPitchGameMask();
    const bar = mask.element.querySelector('[role=progressbar]')!;
    const fill = mask.element.querySelector<HTMLElement>('.game-glass-fill')!;
    expect(mask.element.querySelector('.game-glass-intact')?.getAttribute('fill')).toBe('none');
    game.begin();
    samples(game, 1200, 1300);
    mask.update(game, 1300);
    expect(fill.style.transform).toBe('scaleX(0.5)');
    expect(bar.getAttribute('aria-valuenow')).toBe('50');
    game.sample(1350, 'a', false);
    mask.update(game, 1350);
    expect(fill.style.transform).toBe('scaleX(0)');
    game.begin();
    samples(game, 1200, 1400);
    mask.update(game, 1400);
    expect(mask.element.dataset.cup).toBe('won');
    expect(bar.getAttribute('aria-valuenow')).toBe('100');
    mask.update(game, 3999);
    expect(mask.element.dataset.cup).toBe('won');
    mask.update(game, 4000);
    expect(mask.element.dataset.cup).toBe('pending');
    expect(bar.getAttribute('aria-valuenow')).toBe('0');
    game.finish();
    mask.update(game, 0);
    expect(mask.element.hidden).toBe(true);
    game.reset();
    mask.update(game, 0);
    expect(mask.element.hidden).toBe(false);
    mask.update(undefined, 0);
    expect(mask.element.hidden).toBe(true);
  });
});
