// Transport icons drawn as simple inline SVG shapes (no icon library).
// They inherit the button's text colour; buttons carry translated labels.
export type IconName = 'play' | 'pause' | 'start' | 'prev' | 'next' | 'loop' | 'more' | 'settings' | 'close' | 'folder' | 'share' | 'download' | 'solo' | 'pdf' | 'metronome' | 'speaker' | 'piano' | 'library' | 'trash' | 'install' | 'iosShare' | 'info' | 'qr';

const PATHS: Record<IconName, string> = {
  play: '<path d="M8 5v14l11-7z"/>',
  pause: '<path d="M6 5h4v14H6zM14 5h4v14h-4z"/>',
  start: '<path d="M4 5h2.5v14H4zM14 6v12L7 12zM21 6v12l-7-6z"/>',
  prev: '<path d="M15 6v12L6 12zM17 5h2.5v14H17z"/>',
  next: '<path d="M9 6v12l9-6zM4.5 5H7v14H4.5z"/>',
  more: '<circle cx="12" cy="5" r="2.2"/><circle cx="12" cy="12" r="2.2"/><circle cx="12" cy="19" r="2.2"/>',
  settings: '<path d="M3 6h10v2H3zM17 6h4v2h-4zM14 4h2.5v6H14zM3 16h4v2H3zM11 16h10v2H11zM7.5 14H10v6H7.5z"/>',
  close: '<path d="M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12 19 17.6 17.6 19 12 13.4 6.4 19 5 17.6 10.6 12 5 6.4z"/>',
  folder: '<path d="M3 6h7l2 2h9v11H3zM5 10v7h14v-7z"/>',
  share: '<circle cx="6" cy="12" r="2.8"/><circle cx="18" cy="5.5" r="2.8"/><circle cx="18" cy="18.5" r="2.8"/><path d="m7.6 11 9-4.6.9 1.7-9 4.6zM8.5 12.4l9 4.6-.9 1.7-9-4.6z"/>',
  download: '<path d="M11 3h2v9.2l3.3-3.3 1.4 1.4L12 16 6.3 10.3l1.4-1.4 3.3 3.3zM4 18h16v2H4z"/>',
  solo: '<path d="M3 7h18v1.5H3zM3 10.5h18V12H3zM3 14h18v1.5H3zM9 3h2v11.2a3 3 0 1 1-2-2.8z"/>',
  pdf: '<path d="M6 2h8l5 5v15H6zM8 4v16h9V8h-4V4zM11.5 10h2v4.2l1.6-1.6 1.4 1.4-4 4-4-4 1.4-1.4 1.6 1.6z"/>',
  metronome: '<path d="M9 3h6l4 18H5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M12 16 17.5 5.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="16" r="1.8"/><path d="M6 18h12v2H6z"/>',
  speaker: '<path d="M3 9h4l5-4v14l-5-4H3z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  piano: '<path d="M3 4h18v16H3zM5 6v12h2.5v-5H6.5V6zm4.5 0v7h-1v5h3.5v-5h-1V6zm4.5 0v7h-1v5h3.5v-5h-1V6zm4 0v7h-1v5H19V6z" fill-rule="evenodd"/>',
  library: '<path d="M4 4h3v16H4zM9 4h3v16H9zM14.2 4.6l2.9-.8 4.1 15.5-2.9.8z"/>',
  install: '<path d="M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm0 3v14h10V5zM11 6h2v6.2l2.3-2.3 1.4 1.4L12 16l-4.7-4.7 1.4-1.4 2.3 2.3z"/>',
  iosShare: '<path d="M11 3.5h2v10h-2z"/><path d="M12 2 7.5 6.5l1.4 1.4L12 4.8l3.1 3.1 1.4-1.4z"/><path d="M5 9h4v2H7v9h10v-9h-2V9h4v13H5z"/>',
  qr: '<path d="M3 3h8v8H3zm2 2v4h4V5zm8-2h8v8h-8zm2 2v4h4V5zM3 13h8v8H3zm2 2v4h4v-4zM6 6h2v2H6zm10 0h2v2h-2zM6 16h2v2H6zm7-3h2v2h-2zm2 2h2v2h-2zm2-2h4v2h-4zm-4 4h2v4h-2zm4 0h2v2h-2zm2 2h2v2h-2zm-2 2h2v2h-2z"/>',
  info: '<path d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm0 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm-1 6h2v7h-2zm0-3h2v2h-2z"/>',
  trash: '<path d="M9 3h6l1 2h4v2H4V5h4zM6 8h12l-1 13H7zm3 2v9h1.8v-9zm4.2 0v9H15v-9z"/>',
  loop: '<path d="M7 7h10v3l4-4-4-4v3H5v6h2zM17 17H7v-3l-4 4 4 4v-3h12v-6h-2z"/>',
};

export function iconSvg(name: IconName): string {
  return `<svg class="icon" viewBox="0 0 24 24" width="26" height="26" fill="currentColor" aria-hidden="true" focusable="false">${PATHS[name]}</svg>`;
}
