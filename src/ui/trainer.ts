// Trainer page: loads a score, plays it and shows the per-voice mixer.
// Notation and the full rehearsal controls arrive in later PRs.
import type { AudioBackend } from '../audio/player';
import { DEFAULT_MIX, type PartMix } from '../audio/mixer';
import { Player } from '../audio/player';
import { t, type MessageKey } from '../i18n';
import { ImportError, openScore } from '../import';
import type { NotationView } from '../notation/osmd-view';
import type { Score } from '../model/score';
import { buildTimeline, eventsAt, measureInstanceAt, type PlaybackTimeline } from '../timeline/timeline';

export const DEMO_SCORE_URL = 'scores/demo-satb.musicxml';

interface State {
  score?: Score;
  timeline?: PlaybackTimeline;
  player?: Player;
  view?: NotationView;
  mix: Record<string, PartMix>;
  starting: boolean;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
}

export function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function errorMessageKey(error: unknown): MessageKey {
  if (error instanceof ImportError) return `error.${error.code}` as MessageKey;
  return 'error.network';
}

export interface Trainer {
  /** Re-applies text after the language changes. */
  refresh(): void;
}

export function mountTrainer(root: HTMLElement, options: { scoreUrl: string; isDemo: boolean; backend?: () => Promise<AudioBackend> }): Trainer {
  const state: State = { mix: {}, starting: false };
  const createBackend = options.backend ?? (async () => (await import('../audio/tone-backend')).createToneBackend());

  const header = el('section', { class: 'score-header' });
  const title = el('h1', { class: 'score-title' });
  const byline = el('p', { class: 'score-byline' });
  const notice = el('p', { class: 'notice' });
  header.append(title, byline, notice);

  const notation = el('section', { class: 'panel notation' });
  const notationStatus = el('p', { class: 'hint' });
  const sheet = el('div', { class: 'sheet' });
  notation.append(notationStatus, sheet);

  const transport = el('section', { class: 'transport' });
  const playButton = el('button', { class: 'play', type: 'button' });
  const stopButton = el('button', { type: 'button' });
  const position = el('output', { class: 'position', 'aria-live': 'off' });
  transport.append(stopButton, playButton, position);

  const mixer = el('section', { class: 'panel mixer' });
  const mixerTitle = el('h2');
  const mixerRows = el('div', { class: 'mixer-rows' });
  const soundNote = el('p', { class: 'hint' });
  mixer.append(mixerTitle, mixerRows, soundNote);

  const status = el('p', { class: 'status', role: 'status' });
  root.replaceChildren(header, status, notation, transport, mixer);

  function getMix(partId: string): PartMix {
    return state.player?.getMix(partId) ?? state.mix[partId] ?? { ...DEFAULT_MIX };
  }

  function setMix(partId: string, change: Partial<PartMix>): void {
    state.mix[partId] = { ...getMix(partId), ...change };
    state.player?.setMix(partId, change);
    renderMixer();
  }

  function renderMixer(): void {
    const parts = state.score?.parts ?? [];
    mixerRows.replaceChildren(
      ...parts.map((part) => {
        const mix = getMix(part.id);
        const row = el('div', { class: 'mixer-row' });
        const name = el('span', { class: 'part-name' }, part.name);
        const slider = el('input', {
          type: 'range',
          min: '0',
          max: '100',
          step: '1',
          value: String(Math.round(mix.gain * 100)),
          'aria-label': t('mixer.volume', { part: part.name }),
        });
        slider.addEventListener('input', () => setMix(part.id, { gain: Number(slider.value) / 100 }));
        const mute = el('button', { type: 'button', class: 'toggle', 'aria-pressed': String(mix.mute), 'aria-label': t('mixer.muteLabel', { part: part.name }) }, t('mixer.mute'));
        mute.addEventListener('click', () => setMix(part.id, { mute: !getMix(part.id).mute }));
        const solo = el('button', { type: 'button', class: 'toggle', 'aria-pressed': String(mix.solo), 'aria-label': t('mixer.soloLabel', { part: part.name }) }, t('mixer.solo'));
        solo.addEventListener('click', () => setMix(part.id, { solo: !getMix(part.id).solo }));
        row.append(name, slider, mute, solo);
        return row;
      }),
    );
  }

  function renderPosition(): void {
    const total = state.timeline?.durationMs ?? 0;
    const current = state.player?.positionMs ?? 0;
    position.textContent = t('player.position', { current: formatTime(Math.min(current, total)), total: formatTime(total) });
  }

  function renderStatic(): void {
    title.textContent = state.score?.title || (state.score ? '' : t('score.loading'));
    byline.textContent = state.score?.composer ? t('score.byline', { composer: state.score.composer }) : '';
    notice.textContent = options.isDemo ? t('score.demoNotice') : '';
    notice.hidden = !options.isDemo;
    playButton.textContent = state.starting ? t('player.audioLoading') : state.player?.playing ? t('player.pause') : t('player.play');
    playButton.disabled = !state.timeline || state.starting;
    stopButton.textContent = t('player.stop');
    stopButton.disabled = !state.timeline;
    mixerTitle.textContent = t('mixer.title');
    soundNote.textContent = t('player.soundNote');
    renderPosition();
    renderMixer();
  }

  let lastMeasure = -1;
  function renderHighlight(): void {
    const { timeline, player, view } = state;
    if (!timeline || !view) return;
    if (!player || (!player.playing && player.positionMs === 0)) {
      view.highlight([]);
      lastMeasure = -1;
      return;
    }
    const ms = player.positionMs;
    view.highlight(eventsAt(timeline, ms).map((e) => e.eventId));
    const measure = measureInstanceAt(timeline, ms);
    if (measure !== lastMeasure) {
      lastMeasure = measure;
      view.revealActive(sheet);
    }
  }

  let frame = 0;
  function tick(): void {
    renderPosition();
    renderHighlight();
    if (state.player?.playing) frame = requestAnimationFrame(tick);
    else {
      frame = 0;
      renderStatic();
    }
  }

  async function ensurePlayer(): Promise<Player> {
    if (state.player) return state.player;
    const player = new Player(await createBackend());
    player.load(state.timeline!, state.score!.parts);
    for (const [id, mix] of Object.entries(state.mix)) player.setMix(id, mix);
    player.onEnd(() => {
      renderStatic();
      renderHighlight();
    });
    state.player = player;
    return player;
  }

  playButton.addEventListener('click', async () => {
    if (!state.timeline) return;
    try {
      if (state.player?.playing) {
        state.player.pause();
      } else {
        state.starting = !state.player;
        renderStatic();
        const player = await ensurePlayer();
        await player.play();
        state.starting = false;
        if (!frame) frame = requestAnimationFrame(tick);
      }
    } catch (error) {
      console.error(error);
      state.starting = false;
      status.textContent = t('error.audio');
    }
    renderStatic();
  });

  stopButton.addEventListener('click', () => {
    state.player?.stop();
    renderStatic();
    renderHighlight();
  });

  async function load(): Promise<void> {
    renderStatic();
    try {
      const response = await fetch(options.scoreUrl);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const { score, xml } = await openScore(bytes, options.scoreUrl);
      state.score = score;
      state.timeline = buildTimeline(score);
      status.textContent = '';
      renderStatic();
      await showNotation(xml, score);
    } catch (error) {
      console.error(error);
      status.textContent = `${t('error.title')} ${t(errorMessageKey(error))}`;
    }
    renderStatic();
  }

  async function showNotation(xml: string, score: Score): Promise<void> {
    notationStatus.textContent = t('notation.loading');
    try {
      const { NotationView } = await import('../notation/osmd-view');
      state.view ??= new NotationView(sheet);
      await state.view.load(xml, score);
      notationStatus.textContent = '';
    } catch (error) {
      console.error(error);
      notationStatus.textContent = t('notation.error');
    }
  }

  void load();
  return { refresh: renderStatic };
}
