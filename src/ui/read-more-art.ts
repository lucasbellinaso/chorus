// A drawing of a WhatsApp message with a Chorus link, in two steps: (1) the
// message as it first shows, cut short, with "Ler mais" marked, and (2) the
// whole message with the blue link at its end marked. Shown when a link
// arrives cut, and drawn into the link preview image (public/icons/og-read-more.png,
// see docs/ICONS.md). Original drawing made for Chorus, CC0.

export interface ReadMoreArtText {
  /** WhatsApp's own words for the button, in the singer's language ("Ler mais"). */
  readMore: string;
  /** Short name for the title line, as in a shared message. */
  title: string;
}

const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The drawing as SVG markup (viewBox 640 x 360), with a title for screen readers. */
export function readMoreArt(text: ReadMoreArtText, label: string): string {
  const bubble = '#d9fdd3';
  const line = '#8a9a8c';
  const link = '#027eb5';
  const mark = '#ffd43b';
  const ink = '#17283c';
  const step = (n: number, x: number, y: number) =>
    `<circle cx="${x}" cy="${y}" r="22" fill="${ink}"/><text x="${x}" y="${y + 9}" text-anchor="middle" font-size="26" font-weight="700" fill="#fff">${n}</text>`;
  const linkLine = (x: number, y: number, w: number) => `<rect x="${x}" y="${y}" width="${w}" height="10" rx="5" fill="${link}"/>`;
  const greyLine = (x: number, y: number, w: number) => `<rect x="${x}" y="${y}" width="${w}" height="10" rx="5" fill="${line}"/>`;
  const title = esc(text.title);
  const readMore = esc(text.readMore);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" role="img" aria-label="${esc(label)}" font-family="system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif">
  <title>${esc(label)}</title>
  <!-- 1: the message as it first shows, cut short -->
  <g>
    <rect x="20" y="40" width="260" height="190" rx="18" fill="${bubble}"/>
    <text x="44" y="82" font-size="24" font-weight="700" fill="${ink}">${title}</text>
    ${greyLine(44, 102, 170)}
    ${linkLine(44, 128, 212)}
    ${linkLine(44, 148, 212)}
    ${linkLine(44, 168, 120)}
    <rect x="128" y="182" width="140" height="40" rx="20" fill="${mark}"/>
    <text x="198" y="210" text-anchor="middle" font-size="22" font-weight="700" fill="${ink}">${readMore}</text>
    ${step(1, 30, 40)}
  </g>
  <!-- arrow from 1 to 2 -->
  <path d="M296 135 h36" stroke="${ink}" stroke-width="8" stroke-linecap="round"/>
  <path d="M326 117 l22 18 l-22 18 z" fill="${ink}"/>
  <!-- 2: the whole message, the link at its end -->
  <g>
    <rect x="360" y="20" width="260" height="320" rx="18" fill="${bubble}"/>
    <text x="384" y="62" font-size="24" font-weight="700" fill="${ink}">${title}</text>
    ${greyLine(384, 82, 170)}
    <rect x="374" y="104" width="232" height="222" rx="14" fill="${mark}"/>
    ${linkLine(384, 116, 212)}
    ${linkLine(384, 136, 212)}
    ${linkLine(384, 156, 212)}
    ${linkLine(384, 176, 212)}
    ${linkLine(384, 196, 212)}
    ${linkLine(384, 216, 212)}
    ${linkLine(384, 236, 212)}
    ${linkLine(384, 256, 212)}
    ${linkLine(384, 276, 212)}
    ${linkLine(384, 296, 140)}
    ${step(2, 370, 20)}
  </g>
</svg>`;
}
