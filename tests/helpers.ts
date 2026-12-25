/** Wraps measures for one or more parts into a minimal score-partwise document. */
export function scoreXml(parts: Array<{ id: string; name: string; measures: string }>): string {
  const list = parts.map((p) => `<score-part id="${p.id}"><part-name>${p.name}</part-name></score-part>`).join('');
  const body = parts.map((p) => `<part id="${p.id}">${p.measures}</part>`).join('');
  return `<?xml version="1.0"?><score-partwise version="4.0"><part-list>${list}</part-list>${body}</score-partwise>`;
}
