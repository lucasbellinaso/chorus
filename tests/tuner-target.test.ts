// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseMusicXml } from '../src/import';
import { buildTimeline } from '../src/timeline/timeline';
import { targetAt, targetForEvent, targetName } from '../src/tuner/target';
import { scoreXml } from './helpers';
import { planScoreTap } from '../src/ui/note-tap';

const note = (step: string, octave: number, extra = '') => `<note>${extra}<pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>1</duration></note>`;
const score = parseMusicXml(scoreXml([
  { id: 'P1', name: 'Tenor', measures: `<measure number="1"><attributes><divisions>1</divisions><transpose><diatonic>0</diatonic><chromatic>0</chromatic><octave-change>-1</octave-change></transpose></attributes><sound tempo="60"/>${note('C', 4)}<note><rest/><duration>1</duration></note>${note('E', 4)}${note('G', 4, '<chord/>')}</measure>` },
  { id: 'P2', name: 'Soprano', measures: `<measure number="1"><attributes><divisions>1</divisions></attributes>${note('G', 4)}${note('A', 4)}${note('B', 4)}</measure>` },
]));
const timeline = buildTimeline(score);
describe('voice target from the heard timeline', () => {
  it('uses the sounding octave and the selected voice', () => {
    const target = targetAt(timeline, 100, ['P1','P2'], ['P1']);
    expect(target).toMatchObject({ kind: 'note', midi: 48, partId: 'P1' });
    if (target.kind === 'note') expect(targetName(target, score, 'pt')).toBe('Dó3');
    expect(targetAt(timeline, 100, ['P1','P2'], ['P2'])).toMatchObject({ kind: 'note', midi: 67 });
  });
  it('a tapped score note overrides voice selection using its sounding pitch', () => {
    const tenor = timeline.events.find(event => event.partId === 'P1' && event.startMs === 0)!;
    const soprano = timeline.events.find(event => event.partId === 'P2' && event.startMs === 0)!;
    const rest = timeline.events.find(event => event.partId === 'P1' && event.kind === 'rest')!;
    const chord = timeline.events.find(event => event.partId === 'P1' && event.startMs === 2000)!;
    expect(targetForEvent(timeline, tenor.eventId)).toMatchObject({ kind: 'note', midi: 48, eventId: tenor.eventId });
    expect(targetForEvent(timeline, soprano.eventId)).toMatchObject({ kind: 'note', midi: 67 });
    expect(targetForEvent(timeline, rest.eventId)).toEqual({ kind: 'rest' });
    expect(targetForEvent(timeline, chord.eventId)).toEqual({ kind: 'ambiguous' });
  });
  it('auditions with the tuner off without activating capture', () => {
    const event = timeline.events.find(item => item.partId === 'P1' && item.startMs === 0)!;
    const state = { playing: false, busy: false, tunerOn: false };
    const off = planScoreTap(timeline, event.eventId, state);
    expect(off).toMatchObject({ ms: 0, reference: { midi: 48 }, activateTuner: false });
    expect(planScoreTap(timeline, event.eventId, { ...state, tunerOn: true }))
      .toEqual({ ...off, activateTuner: true });
    // While playing or waiting for playback, a tap navigates without overlay.
    expect(planScoreTap(timeline, event.eventId, { ...state, playing: true, tunerOn: true }))
      .toEqual({ ms: 0, activateTuner: false });
    expect(planScoreTap(timeline, event.eventId, { ...state, busy: true }))
      .toEqual({ ms: 0, activateTuner: false });
    const rest = timeline.events.find(item => item.partId === 'P1' && item.kind === 'rest')!;
    expect(planScoreTap(timeline, rest.eventId, state))
      .toEqual({ ms: rest.startMs, activateTuner: false });
  });
  it('keeps tied pitches through measure boundaries and follows repeats', () => {
    const tied = (type: string) => `<note><pitch><step>A</step><octave>3</octave></pitch><duration>1</duration><tie type="${type}"/></note>`;
    const repeated = parseMusicXml(scoreXml([{ id: 'P1', name: 'Tenor', measures:
      `<measure number="1"><attributes><divisions>1</divisions></attributes><sound tempo="60"/><barline location="left"><repeat direction="forward"/></barline>${tied('start')}</measure>
      <measure number="2">${tied('stop')}<barline location="right"><repeat direction="backward"/></barline></measure>` }]));
    const tl = buildTimeline(repeated);
    const first = targetAt(tl, 100, ['P1'], []);
    const second = targetAt(tl, 1100, ['P1'], []);
    expect(first).toEqual(second);
    expect(first).toMatchObject({ kind: 'note', midi: 57, startMs: 0, endMs: 2000 });
    const continuation = tl.events.find(event => event.startMs === 1000)!;
    expect(targetForEvent(tl, continuation.eventId)).toMatchObject({ kind: 'note', midi: 57, eventId: continuation.eventId, startMs: 1000 });
    expect(targetAt(tl, 2100, ['P1'], [])).toMatchObject({ kind: 'note', midi: 57, startMs: 2000, endMs: 4000 });
  });
  it('does not choose a pitch from rests or chords or several selected parts', () => {
    expect(targetAt(timeline, 1100, ['P1','P2'], ['P1'])).toEqual({ kind: 'rest' });
    expect(targetAt(timeline, 2100, ['P1','P2'], ['P1'])).toEqual({ kind: 'ambiguous' });
    expect(targetAt(timeline, 100, ['P1','P2'], ['P1','P2'])).toEqual({ kind: 'chooseVoice' });
    expect(targetAt(timeline, 100, ['P1','P2'], [])).toEqual({ kind: 'chooseVoice' });
    expect(targetAt(timeline, 100, ['P1'], [])).toMatchObject({ kind: 'note', midi: 48 });
    expect(targetAt(timeline, timeline.durationMs, ['P1'], [])).toEqual({ kind: 'rest' });
  });
});
