// Self-reported, local result links. No account, signature, ranking or upload.
import { PITCH_GAME_PATH } from '../tuner/pitch-game';

export interface PitchGameResult { score: number; total: number }

function valid(score: number, total: number): boolean {
  return Number.isInteger(score) && Number.isInteger(total) && total >= 1 && total <= 100 && score >= 0 && score <= total;
}

export function buildPitchResultLink(base: string, score: number, total: number): string {
  if (!valid(score, total)) throw new RangeError('Invalid game result');
  const url = new URL(base);
  url.search = '';
  url.hash = '';
  url.searchParams.set('score', PITCH_GAME_PATH);
  url.searchParams.set('tuner', '1');
  url.searchParams.set('gameResult', `${score}-${total}`);
  return url.href;
}

export function readPitchResultLink(search: string): PitchGameResult | undefined {
  const params = new URLSearchParams(search);
  if (params.get('score') !== PITCH_GAME_PATH) return;
  const match = /^(\d{1,3})-(\d{1,3})$/.exec(params.get('gameResult') ?? '');
  if (!match) return;
  const score = Number(match[1]), total = Number(match[2]);
  if (valid(score, total)) return { score, total };
}
