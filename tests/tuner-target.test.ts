// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseMusicXml } from '../src/import';
import { buildTimeline } from '../src/timeline/timeline';
import { targetAt, targetName } from '../src/tuner/target';
import { scoreXml } from './helpers';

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
