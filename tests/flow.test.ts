// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMusicXml } from '../src/import';
import { toNumber } from '../src/model/rational';
import { buildFlowTrack, flowOffset, flowX, playedCount, type MeasureSpan } from '../src/notation/flow';
import { buildTimeline } from '../src/timeline/timeline';
import { scoreXml } from './helpers';

// Fake drawing: each measure is 100 px wide starting at 50 px; a note sits at
// its onset's fraction of the measure, plus 10 px of padding.
function layout(xml: string) {
  const score = parseMusicXml(xml);
  const timeline = buildTimeline(score);
  const spans = new Map<number, MeasureSpan>(score.measures.map((m) => [m.index, { start: 50 + m.index * 100, end: 150 + m.index * 100 }]));
  const eventX = new Map<string, number>();
  for (const event of score.events) {
    const measure = score.measures[event.measureIndex]!;
    const frac = (toNumber(event.start) - toNumber(measure.start)) / toNumber(measure.duration);
    eventX.set(event.id, spans.get(event.measureIndex)!.start + 10 + frac * 80);
  }
  return { score, timeline, eventX, spans, track: buildFlowTrack(timeline, eventX, spans) };
}

const note = (dur: number, step = 'C') => `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>${dur}</duration></note>`;
const first = (n: number) => `<measure number="${n}"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><sound tempo="60"/>`;

describe('Flow Mode track', () => {
  it('puts each note under the playhead exactly when it starts sounding', () => {
    const xml = scoreXml([{ id: 'P1', name: 'S', measures: `${first(1)}${note(1)}${note(1)}${note(2)}</measure><measure number="2">${note(4)}</measure>` }]);
    const { track } = layout(xml);
    // 60 bpm: one beat = 1000 ms. Note x = 60 + 20 * beat in bar 1.
    expect(flowX(track, 0)).toBeCloseTo(60);
    expect(flowX(track, 1000)).toBeCloseTo(80);
    expect(flowX(track, 2000)).toBeCloseTo(100);
    expect(flowX(track, 4000)).toBeCloseTo(160); // bar 2's note
  });

  it('moves smoothly between notes, never backwards inside a passage without repeats', () => {
    const xml = readFileSync('tests/fixtures/satb-synthetic.musicxml', 'utf8');
    const { track, timeline } = layout(xml);
    expect(flowX(track, 500)).toBeGreaterThan(flowX(track, 0));
    let previous = -Infinity;
    for (let ms = 0; ms <= timeline.durationMs; ms += 37) {
      const x = flowX(track, ms);
      expect(x).toBeGreaterThanOrEqual(previous - 1e-9);
      previous = x;
    }
  });

  it('uses the leftmost notehead when several voices start together', () => {
    const xml = readFileSync('tests/fixtures/satb-synthetic.musicxml', 'utf8');
    const { score, timeline, eventX, spans } = layout(xml);
    const shifted = new Map(eventX);
    const alto = score.events.find((e) => e.partId === 'PA' && e.measureIndex === 0)!;
    shifted.set(alto.id, eventX.get(alto.id)! - 4);
    expect(flowX(buildFlowTrack(timeline, shifted, spans), 0)).toBeCloseTo(eventX.get(alto.id)! - 4);
  });

  it('jumps back to the start of a repeated passage', () => {
    const bar = (n: number, right = '') => `${n === 1 ? first(1) : `<measure number="${n}">`}${note(4)}${right ? `<barline location="right">${right}</barline>` : ''}</measure>`;
    const xml = scoreXml([{ id: 'P1', name: 'S', measures: bar(1) + bar(2, '<repeat direction="backward"/>') + bar(3) }]);
    const { track } = layout(xml);
    // Played: 1 2 1 2 3, 4 s each. Bar 2's note at x 160, bar 1's at 60.
    expect(flowX(track, 7999)).toBeGreaterThan(240);
    expect(flowX(track, 8000)).toBeCloseTo(60);
    expect(flowX(track, 12000)).toBeCloseTo(160);
    expect(flowX(track, 16000)).toBeCloseTo(260);
  });

  it('starts from the barline when the bar opens with a rest', () => {
    const rest = '<note><rest/><duration>2</duration></note>';
    const xml = scoreXml([{ id: 'P1', name: 'S', measures: `${first(1)}${rest}${note(2)}</measure>` }]);
    const { track } = layout(xml);
    // The rest is drawn too, so it sets the first point; without x for it the barline does.
    expect(flowX(track, 0)).toBeCloseTo(60);
    const noRest = buildFlowTrack(layout(xml).timeline, new Map([...layout(xml).eventX].filter(([id]) => !id.endsWith('e1'))), layout(xml).spans);
    expect(flowX(noRest, 0)).toBeCloseTo(50);
    expect(flowX(noRest, 2000)).toBeCloseTo(100);
  });

  it('clamps before the start and after the end, and converts to a CSS offset', () => {
    const xml = scoreXml([{ id: 'P1', name: 'S', measures: `${first(1)}${note(4)}</measure>` }]);
    const { track } = layout(xml);
    expect(flowX(track, -300)).toBeCloseTo(60);
    expect(flowX(track, 99999)).toBeCloseTo(150);
    expect(flowOffset(track, 0, 100)).toBeCloseTo(40);
    expect(flowX({ times: [], xs: [] }, 5)).toBe(0);
  });

  it('counts the notes already past the playhead', () => {
    const xs = [10, 20, 30, 40].map((x) => ({ x }));
    expect(playedCount(xs, 5)).toBe(0);
    expect(playedCount(xs, 30)).toBe(2); // the note under the line is not played yet
    expect(playedCount(xs, 33)).toBe(3);
    expect(playedCount(xs, 1000)).toBe(4);
  });
});
