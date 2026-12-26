// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMusicXml } from '../src/import';
import { toNumber } from '../src/model/rational';
import { DEFAULT_FOLLOWER, FlowFollower, buildFlowTrack, flowOffset, flowSpeed, flowX, followerFromQuery, type MeasureSpan } from '../src/notation/flow';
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

  it('never jumps at a barline, also after a rest', () => {
    const rest = (d: number) => `<note><rest/><duration>${d}</duration></note>`;
    const xml = scoreXml([
      { id: 'P1', name: 'S', measures: `${first(1)}${note(2)}${rest(2)}</measure><measure number="2">${note(4)}</measure><measure number="3">${rest(1)}${note(3)}</measure>` },
      { id: 'P2', name: 'A', measures: `${first(1)}${rest(4)}</measure><measure number="2">${rest(2)}${note(2, 'A')}</measure><measure number="3">${note(4, 'E')}</measure>` },
    ]);
    const { track, timeline } = layout(xml);
    // Sample every 5 ms: between two samples the score moves at most a few px.
    let previous = flowX(track, 0);
    let biggest = 0;
    for (let ms = 5; ms <= timeline.durationMs; ms += 5) {
      const x = flowX(track, ms);
      biggest = Math.max(biggest, Math.abs(x - previous));
      expect(x).toBeGreaterThanOrEqual(previous - 1e-9);
      previous = x;
    }
    expect(biggest).toBeLessThan(1);
  });

  it('reaches every drawn note at the moment it starts, with speed changing gradually', () => {
    const xml = readFileSync('tests/fixtures/satb-synthetic-32bars.musicxml', 'utf8');
    const { track, timeline, eventX } = layout(xml);
    // Every onset: the leftmost notehead starting then is under the playhead.
    const leftmost = new Map<number, number>();
    for (const e of timeline.events) {
      const x = eventX.get(e.eventId)!;
      leftmost.set(e.startMs, Math.min(leftmost.get(e.startMs) ?? Infinity, x));
    }
    for (const [ms, x] of leftmost) expect(flowX(track, ms)).toBeCloseTo(x, 6);
    // Speed just before and just after each key point (no repeats here):
    // continuous, unlike straight lines between notes.
    const speed = (ms: number) => (flowX(track, ms + 0.5) - flowX(track, ms - 0.5)) / 1;
    let worst = 0;
    for (const t of track.times.slice(1, -1)) worst = Math.max(worst, Math.abs(speed(t - 2) - speed(t + 2)));
    const typical = (track.xs[track.xs.length - 1]! - track.xs[0]!) / timeline.durationMs;
    expect(worst).toBeLessThan(typical * 0.2);
  });
});

describe('closed-loop follower', () => {
  const xml = readFileSync('tests/fixtures/satb-synthetic-32bars.musicxml', 'utf8');
  const { track, timeline } = layout(xml);

  // Simulates a phone: frames of uneven length (some dropped) and an audio
  // clock that only advances in 23 ms steps, at a rehearsal tempo factor.
  function run(tempo: number, settings = DEFAULT_FOLLOWER) {
    const follower = new FlowFollower({ ...settings });
    const out: Array<{ wall: number; trueMs: number; x: number; v: number }> = [];
    let wall = 0;
    let frame = 0;
    while (wall < (timeline.durationMs / tempo) * 0.98) {
      frame++;
      const dt = frame % 37 === 0 ? 50 : frame % 2 ? 15 : 18.4; // ms, with a dropped frame now and then
      wall += dt;
      const trueMs = wall * tempo;
      const heardMs = Math.floor(trueMs / 23) * 23; // coarse audio clock
      const x = follower.step(flowX(track, heardMs), flowSpeed(track, heardMs) * tempo * 1000, dt / 1000);
      out.push({ wall, trueMs, x, v: follower.v });
    }
    return { out, follower };
  }

  for (const tempo of [1, 0.6]) {
    it(`keeps notes on the playhead within a few pixels at tempo ${tempo * 100} %`, () => {
      const { out } = run(tempo);
      let worst = 0;
      for (const p of out.slice(10)) worst = Math.max(worst, Math.abs(p.x - flowX(track, p.trueMs)));
      expect(worst).toBeLessThan(4);
    });
  }

  it('changes speed only through bounded acceleration (no jumps in speed)', () => {
    const { out, follower } = run(1);
    for (let k = 1; k < out.length; k++) {
      const dt = (out[k]!.wall - out[k - 1]!.wall) / 1000;
      expect(Math.abs(out[k]!.v - out[k - 1]!.v)).toBeLessThanOrEqual(follower.settings.maxAccel * dt + 1e-6);
    }
  });

  it('jumps instead of chasing after a seek or a long pause', () => {
    const follower = new FlowFollower();
    follower.step(100, 50, 0.016);
    expect(follower.step(900, 50, 0.016)).toBe(900); // seek: far away
    follower.step(905, 50, 0.016);
    expect(follower.step(910, 50, 1)).toBe(910); // tab was hidden for a second
  });

  it('settles on a step without overshoot and never moves backwards', () => {
    for (const step of [5, 30, 79]) {
      const follower = new FlowFollower();
      follower.reset(0);
      let previous = 0;
      for (let k = 0; k < 120; k++) {
        const x = follower.step(step, 0, 1 / 60);
        expect(x).toBeLessThanOrEqual(step + 1e-9);
        expect(x).toBeGreaterThanOrEqual(previous - 1e-9);
        expect(follower.v).toBeGreaterThanOrEqual(0);
        previous = x;
      }
      expect(previous).toBeGreaterThan(step - 0.5); // and it gets there (within 2 s)
    }
  });

  it('catches up with a moving line from behind without passing it', () => {
    const follower = new FlowFollower();
    follower.reset(0, 0);
    let ref = 40;
    for (let k = 0; k < 120; k++) {
      ref += 120 / 60; // line moving at 120 px/s
      const x = follower.step(ref, 120, 1 / 60);
      expect(x).toBeLessThanOrEqual(ref + 1e-9);
    }
    expect(ref - follower.x).toBeLessThan(0.5);
  });

  it('reads its settings from the address within safe limits', () => {
    expect(followerFromQuery('')).toEqual(DEFAULT_FOLLOWER);
    expect(followerFromQuery('?wn=3&amax=800&zeta=1.2')).toMatchObject({ omega: 3, maxAccel: 800, zeta: 1.2 });
    expect(followerFromQuery('?wn=0&zeta=0.3&amax=x')).toMatchObject({ omega: 1, zeta: 1, maxAccel: DEFAULT_FOLLOWER.maxAccel });
  });

  it('reports the expected tracking error for several loop speeds', () => {
    const rows: string[] = [];
    for (const omega of [3, 5, 8, 14]) {
      const { out } = run(1, { ...DEFAULT_FOLLOWER, omega, maxAccel: omega <= 5 ? 1500 : 4000 });
      let worst = 0;
      for (const p of out.slice(10)) worst = Math.max(worst, Math.abs(p.x - flowX(track, p.trueMs)));
      rows.push(`ω=${omega}: ${worst.toFixed(2)} px`);
      expect(worst).toBeLessThan(8);
    }
  });
});

describe('dragging the score', () => {
  it('finds the time under the playhead for a score x, the inverse of flowX', async () => {
    const { flowTimeAt, flowX } = await import('../src/notation/flow');
    const track = { times: [0, 1000, 2000, 4000], xs: [0, 100, 150, 400], slopes: [0.1, 0.075, 0.1, 0.125] };
    for (const ms of [0, 250, 999, 1500, 3000, 4000]) expect(flowTimeAt(track, flowX(track, ms))).toBeCloseTo(ms, -0.5);
    expect(flowTimeAt(track, -50)).toBe(0);
    expect(flowTimeAt(track, 999)).toBe(4000);
  });
});

describe('throwing the score', () => {
  it('measures the release speed from the last 100 ms, and 0 after a pause', async () => {
    const { releaseSpeed } = await import('../src/notation/flow');
    const samples = [{ t: 0, x: 0 }, { t: 100, x: -10 }, { t: 150, x: -60 }, { t: 200, x: -110 }];
    expect(releaseSpeed(samples, 210)).toBeCloseTo(-1000, 0);
    expect(releaseSpeed(samples, 500)).toBe(0);
  });

  it('slides v·τ under friction, fast at first, without passing the target', async () => {
    const { flingDistance, flingTravel, flingDone, FLING_TAU_SEC } = await import('../src/notation/flow');
    expect(flingDistance(-1000)).toBeCloseTo(-1000 * FLING_TAU_SEC);
    const total = -330;
    expect(Math.abs(flingTravel(total, 0.23))).toBeCloseTo(165, -1); // half way after 0.23 s
    let last = 0;
    for (let t = 0; t <= 3; t += 0.05) {
      const x = flingTravel(total, t);
      expect(x).toBeLessThanOrEqual(last + 1e-9);
      expect(x).toBeGreaterThanOrEqual(total);
      last = x;
    }
    expect(flingDone(total, 0.5)).toBe(false);
    expect(flingDone(total, 3)).toBe(true);
  });
});

describe('letting go of the held music', () => {
  it('eases from the release speed back to the normal speed, like a record', async () => {
    const { spinUpAt, spinUpDone } = await import('../src/notation/flow');
    // Let go while still: starts at speed 0 and gets back to normal.
    expect(spinUpAt(1000, 0, 1000, 0)).toBe(1000);
    const early = spinUpAt(1000, 0, 1000, 0.05) - spinUpAt(1000, 0, 1000, 0);
    const late = spinUpAt(1000, 0, 1000, 3.05) - spinUpAt(1000, 0, 1000, 3);
    expect(early).toBeLessThan(20);
    expect(late).toBeCloseTo(50, 0);
    // Thrown forward at 4x: goes faster first, then normal.
    expect(spinUpAt(0, 4000, 1000, 0.05)).toBeGreaterThan(150);
    expect(spinUpDone(4000, 1000, 0.3)).toBe(false);
    expect(spinUpDone(4000, 1000, 3)).toBe(true);
  });
});
