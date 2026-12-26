// Long texts written on the staff that are notes about the score, not
// instructions for singing it, such as "77 compassos e piano do PDF; vozes
// de referência reunidas para estudo.". They would take room above the
// music, so the drawn score leaves them out and the settings sheet lists
// them under "Sobre esta partitura". Short texts (rit., a tempo, Solo,
// Allegro moderato) stay on the staff.

/** From this many characters on, a staff text counts as a note. */
export const NOTE_MIN_LENGTH = 40;

const isNote = (text: string) => text.trim().length >= NOTE_MIN_LENGTH;

/** The long staff texts of a score, once each, in order. */
export function scoreNotes(xml: string): string[] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const out: string[] = [];
  for (const words of Array.from(doc.getElementsByTagName('words'))) {
    const text = (words.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (isNote(text) && !out.includes(text)) out.push(text);
  }
  return out;
}

/** The score without those texts, for drawing; a tempo they carried stays. */
export function withoutScoreNotes(xml: string): string {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) return xml;
  let changed = false;
  for (const words of Array.from(doc.getElementsByTagName('words'))) {
    if (!isNote(words.textContent ?? '')) continue;
    changed = true;
    const type = words.parentElement;
    words.remove();
    if (!type || type.localName !== 'direction-type' || type.children.length > 0) continue;
    const direction = type.parentElement;
    type.remove();
    if (!direction || direction.localName !== 'direction' || direction.querySelector(':scope > direction-type')) continue;
    // Nothing left to draw: keep only what it told the player (a tempo).
    const sound = direction.querySelector(':scope > sound');
    if (sound) direction.replaceWith(sound);
    else direction.remove();
  }
  return changed ? new XMLSerializer().serializeToString(doc) : xml;
}
