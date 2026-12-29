// Reserve a lyric row only in the displayed game score. The original MusicXML
// and the shared rehearsal timeline remain untouched.
export const CUP_MARKER = '🍷 ▱▱▱▱▱▱▱▱▱▱';
export const CUP_STEPS = 10;

export function withGameCups(xml: string): string {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) return xml;
  const verse = 1 + Array.from(doc.getElementsByTagName('lyric')).reduce((max, lyric) => Math.max(max, Number(lyric.getAttribute('number')) || 1), 0);
  for (const note of Array.from(doc.getElementsByTagName('note'))) {
    if (!note.getElementsByTagName('pitch').length || note.getElementsByTagName('chord').length) continue;
    const make = (tag: string, value: string) => {
      const el = doc.createElementNS(note.namespaceURI, tag);
      el.textContent = value;
      return el;
    };
    const lyric = make('lyric', '');
    lyric.setAttribute('number', String(verse));
    lyric.setAttribute('placement', 'below');
    lyric.append(make('syllabic', 'single'), make('text', CUP_MARKER));
    note.append(lyric);
  }
  return new XMLSerializer().serializeToString(doc);
}
