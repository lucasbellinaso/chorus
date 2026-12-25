// Transport icons drawn as simple inline SVG shapes (no icon library).
// They inherit the button's text colour; buttons carry translated labels.
export type IconName = 'play' | 'pause' | 'start' | 'prev' | 'next' | 'loop';

const PATHS: Record<IconName, string> = {
  play: '<path d="M8 5v14l11-7z"/>',
  pause: '<path d="M6 5h4v14H6zM14 5h4v14h-4z"/>',
  start: '<path d="M4 5h2.5v14H4zM14 6v12L7 12zM21 6v12l-7-6z"/>',
  prev: '<path d="M15 6v12L6 12zM17 5h2.5v14H17z"/>',
  next: '<path d="M9 6v12l9-6zM4.5 5H7v14H4.5z"/>',
  loop: '<path d="M7 7h10v3l4-4-4-4v3H5v6h2zM17 17H7v-3l-4 4 4 4v-3h12v-6h-2z"/>',
};

export function iconSvg(name: IconName): string {
  return `<svg class="icon" viewBox="0 0 24 24" width="26" height="26" fill="currentColor" aria-hidden="true" focusable="false">${PATHS[name]}</svg>`;
}
