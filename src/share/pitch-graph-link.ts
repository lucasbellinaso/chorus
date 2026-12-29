export const PITCH_GRAPH_APP = 'pitch-graph';
export interface GraphSelection { note: number; octave: number }
export function graphSelection(search: string): GraphSelection {
  const params = new URLSearchParams(search);
  const note = Number(params.get('note') ?? '0'), octave = Number(params.get('octave') ?? '4');
  return {
    note: Number.isInteger(note) && note >= 0 && note <= 11 ? note : 0,
    octave: Number.isInteger(octave) && octave >= 2 && octave <= 6 ? octave : 4,
  };
}
export function pitchGraphLink(address: string, selected?: GraphSelection, locale?: string): string {
  const url = new URL(address);
  url.search = ''; url.hash = '';
  url.searchParams.set('app', PITCH_GRAPH_APP);
  if (selected) {
    url.searchParams.set('note', String(selected.note));
    url.searchParams.set('octave', String(selected.octave));
  }
  if (locale) url.searchParams.set('lang',locale);
  return url.toString();
}
