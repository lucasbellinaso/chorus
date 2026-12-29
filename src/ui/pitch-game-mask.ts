// A viewport-local game layer, independent of the renderer and its moving SVG.
// The glass is an original inline graphic, not a lyric or a score event.
import { t } from '../i18n';
import type { PitchGame } from '../tuner/pitch-game';

const GLASS = `<svg class="game-glass" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
  <g class="game-glass-intact" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M25 9h50l5 23c3.5 16.5-9 30-30 30S16.5 48.5 20 32Z"/>
    <path d="M50 62v26M31 90h38M36 20l-3 16"/>
  </g>
  <g class="game-glass-shards" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
    <path d="m20 12 23 2-9 20-16-7Z M56 14l22-3 5 19-23 2Z M16 43l21-6-3 23-16-5Z M60 40l23 1-7 20-15-7Z M45 47l10-9 6 18-14 10Z"/>
    <path d="M49 73v13m-17 4h36M9 12l-4-5M91 15l5-6M8 65l-4 6M91 64l5 6"/>
  </g>
</svg>`;

export function createPitchGameMask() {
  const element = document.createElement('div');
  element.className = 'pitch-game-mask';
  element.hidden = true;
  element.innerHTML = GLASS + '<div class="game-glass-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100"><div class="game-glass-fill"></div></div>';
  const progress = element.querySelector<HTMLElement>('.game-glass-progress')!;
  const fill = element.querySelector<HTMLElement>('.game-glass-fill')!;
  let previousGame: PitchGame | undefined;
  let previousId = '';
  let previousState = '';
  let previousProgress = -1;
  return {
    element,
    update(game: PitchGame | undefined, ms: number): void {
      const note = game?.noteAt(ms);
      const hidden = !game || game.finished || !note;
      if (element.hidden !== hidden) element.hidden = hidden;
      if (!game || game.finished || !note) {
        previousGame = undefined;
        previousId = previousState = '';
        previousProgress = -1;
        return;
      }
      const id = note.eventId;
      const state = game.cups.get(id) ?? 'pending';
      const amount = game.progress(id);
      const label = t('game.progress');
      if (progress.getAttribute('aria-label') !== label) progress.setAttribute('aria-label', label);
      if (game !== previousGame || id !== previousId || state !== previousState) {
        element.dataset.eventId = id;
        element.dataset.cup = state;
        previousGame = game;
        previousId = id;
        previousState = state;
      }
      if (amount !== previousProgress) {
        fill.style.transform = `scaleX(${amount})`;
        progress.setAttribute('aria-valuenow', String(Math.floor(amount * 100)));
        previousProgress = amount;
      }
    },
  };
}
