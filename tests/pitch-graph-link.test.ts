import { describe, expect, it } from 'vitest';
import { graphSelection, pitchGraphLink } from '../src/share/pitch-graph-link';
describe('pitch graph link', () => {
  it('removes score data and carries only graph selection and language', () => {
    const link = pitchGraphLink('https://example.test/chorus/?score=some#s4.abc',{note:9,octave:3},'pt');
    expect(link).toBe('https://example.test/chorus/?app=pitch-graph&note=9&octave=3&lang=pt');
    expect(graphSelection(new URL(link).search)).toEqual({note:9,octave:3});
  });
  it('defaults invalid selections', () => {
    expect(graphSelection('?app=pitch-graph&note=12&octave=1')).toEqual({note:0,octave:4});
    expect(graphSelection('?app=pitch-graph')).toEqual({note:0,octave:4});
  });
});
