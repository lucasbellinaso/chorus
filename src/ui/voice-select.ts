// Which voices are chosen. An empty list means all voices ("Todas"), and
// then every voice button shows as selected. Pure, so it is tested alone.

/**
 * Tapping a voice. From "all", it picks just that voice (a singer choosing
 * their part). Otherwise it adds or removes the voice; choosing every voice,
 * or none, goes back to "all".
 */
export function toggleVoice(selected: readonly string[], partId: string, allIds: readonly string[]): string[] {
  if (selected.length === 0) return [partId];
  const next = selected.includes(partId) ? selected.filter((id) => id !== partId) : [...selected, partId];
  if (next.length === 0 || allIds.every((id) => next.includes(id))) return [];
  return allIds.filter((id) => next.includes(id)); // keep score order
}

/** Whether a voice button shows as selected. */
export function isVoiceOn(selected: readonly string[], partId: string): boolean {
  return selected.length === 0 || selected.includes(partId);
}
