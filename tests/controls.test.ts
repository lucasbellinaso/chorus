// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMusicXml } from '../src/import';
import { activeEventsUntil, buildTimeline, eventStartMs, eventsAt, loopRangeForMeasures, stepMeasure } from '../src/timeline/timeline';
import { msToTicks, ticksToMs } from '../src/audio/player';
import { isSafeScorePath, parseSettings, serializeSettings } from '../src/ui/url-state';
import { scoreXml } from './helpers';

describe('rehearsal settings in the address', () => {
  it('reads score, voice, tempo and loop, ignoring unsafe or out-of-range values', () => {
    expect(parseSettings('?score=scores/demo-satb.musicxml&voice=PT&tempo=80&loop=2-3&lang=pt')).toEqual({
      score: 'scores/demo-satb.musicxml',
      voices: ['PT'],
      tempo: 80,
      loop: { from: '2', to: '3' },
    });
    expect(parseSettings('?score=https://evil.example/x.xml&tempo=500&loop=a')).toEqual({});
    expect(parseSettings('?tempo=10')).toEqual({});
  });

  it('round-trips optional rehearsal flags without changing unrelated parameters', () => {
    const options = { noteNames: true, tuner: true, tempo: 75 };
    expect(parseSettings(serializeSettings(options))).toEqual(options);
    expect(parseSettings('?notes=0&tuner=0')).toEqual({ noteNames: false, tuner: false });
    expect(parseSettings('?notes=yes&tuner=auto')).toEqual({});
    expect(serializeSettings({}, '?lang=es&notes=1&tuner=1')).toBe('?lang=es');
  });

  it('accepts only plain relative paths inside the site', () => {
    expect(isSafeScorePath('scores/ave-verum.musicxml')).toBe(true);
    expect(isSafeScorePath('scores/Ave Verum (Byrd).mxl')).toBe(true);
    for (const bad of ['', '/etc/passwd', '../secret.xml', 'scores/../x.xml', '//evil.example/x', 'http://x/y.xml', 'javascript:alert(1)', 'a?b', 'a\\b', 'scores//x']) {
      expect(isSafeScorePath(bad), bad).toBe(false);
    }
  });

  it('writes settings back, keeping other parameters and omitting defaults', () => {
    expect(serializeSettings({ voices: ['PS'], tempo: 100 }, '?lang=es&tempo=70')).toBe('?lang=es&voice=PS');
    expect(serializeSettings({ voices: ['PS', 'PA'] })).toBe('?voice=PS%2CPA');
    expect(parseSettings('?voice=PS,PA,bad%20id,PS').voices).toEqual(['PS', 'PA']);
    expect(serializeSettings({ score: 'scores/a.xml', tempo: 75, loop: { from: '5', to: '8' } })).toBe('?score=scores%2Fa.xml&tempo=75&loop=5-8');
    expect(serializeSettings({})).toBe('');
    const roundTrip = { score: 'scores/a.xml', voices: ['PB', 'PT'], tempo: 60, loop: { from: '1', to: '4' } };
    expect(parseSettings(serializeSettings(roundTrip))).toEqual(roundTrip);
  });
});

describe('passage loop and note seeking', () => {
  const satb = buildTimeline(parseMusicXml(readFileSync('tests/fixtures/satb-synthetic.musicxml', 'utf8')));

  it('covers the chosen bars from the start of the first to the end of the last', () => {
    const range = loopRangeForMeasures(satb, 1, 2)!;
    expect(range.startMs).toBeCloseTo(3333.333, 2);
    expect(range.endMs).toBeCloseTo(10666.667, 2);
    expect(loopRangeForMeasures(satb, 2, 1)).toBeNull();
    expect(loopRangeForMeasures(satb, 9, 9)).toBeNull();
  });

  it('follows repeats when choosing the end of a loop', () => {
    const bar = (n: number, right = '') =>
      `<measure number="${n}">${n === 1 ? '<attributes><divisions>1</divisions></attributes><sound tempo="60"/>' : ''}<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration></note>${right ? `<barline location="right">${right}</barline>` : ''}</measure>`;
    const tl = buildTimeline(parseMusicXml(scoreXml([{ id: 'P1', name: 'S', measures: bar(1) + bar(2, '<repeat direction="backward"/>') + bar(3) }])));
    // Played order: 1 2 1 2 3. A loop of bars 1-2 covers the first pass only.
    expect(loopRangeForMeasures(tl, 0, 1)).toEqual({ startMs: 0, endMs: 8000 });
    expect(loopRangeForMeasures(tl, 1, 2)).toEqual({ startMs: 4000, endMs: 20000 });
  });

  it('finds where a tapped note is first played', () => {
    expect(eventStartMs(satb, 'PT-m1-v1-e2')).toBeCloseTo(5000, 3);
    expect(eventStartMs(satb, 'nope')).toBeUndefined();
  });

  it('steps back and forward one bar at a time', () => {
    const starts = satb.measures.map((m) => m.startMs);
    // Inside bar 2: back goes to its start; right at its start, to bar 1.
    expect(stepMeasure(satb, starts[1]! + 1000, -1)).toBe(starts[1]);
    expect(stepMeasure(satb, starts[1]! + 100, -1)).toBe(starts[0]);
    expect(stepMeasure(satb, 0, -1)).toBe(0);
    expect(stepMeasure(satb, starts[1]! + 100, 1)).toBe(starts[2]);
    const last = starts[starts.length - 1]!;
    expect(stepMeasure(satb, last + 50, 1)).toBe(last);
  });

  it('steps to the next measure from a position read back from the clock, whatever the tempo', () => {
    // At 92 bpm the measure starts fall between clock ticks (e.g. 10434.78 ms).
    const score = parseMusicXml(readFileSync('tests/fixtures/satb-synthetic-32bars.musicxml', 'utf8').replace(/tempo="72"/, 'tempo="92"').replace(/tempo="60"/, 'tempo="92"'));
    const timeline = buildTimeline(score);
    let ms = 0;
    for (let i = 1; i < timeline.measures.length; i++) {
      ms = ticksToMs(msToTicks(stepMeasure(timeline, ms, 1)));
      expect(ms).toBeGreaterThanOrEqual(timeline.measures[i]!.startMs);
      expect(ms - timeline.measures[i]!.startMs).toBeLessThan(2);
    }
    // A hair before a start counts as that measure.
    expect(stepMeasure(timeline, timeline.measures[2]!.startMs - 0.4, 1)).toBe(timeline.measures[3]!.startMs);
  });

  it('finds the sounding events and how long they stay the same, like eventsAt', () => {
    for (let ms = 0; ms < satb.durationMs; ms += 97) {
      const found = activeEventsUntil(satb, ms);
      const ids = (list: Array<{ eventId: string }>) => list.map((e) => e.eventId).sort();
      expect(ids(found.events)).toEqual(ids(eventsAt(satb, ms)));
      expect(found.fromMs).toBeLessThanOrEqual(ms);
      expect(found.untilMs).toBeGreaterThan(ms);
      // Anywhere inside the span the answer is the same.
      expect(ids(eventsAt(satb, (Math.max(found.fromMs, 0) + Math.min(found.untilMs, satb.durationMs)) / 2))).toEqual(ids(found.events));
    }
  });
});
