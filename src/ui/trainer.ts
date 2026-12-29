// Trainer page: opens a score (bundled or from the device), draws it, plays
// it and offers the rehearsal controls: position, tempo, passage loop, voice
// selection and the per-voice mixer. Audio timing lives in the Player; this
// module only reads its position to update the page.
import { DEFAULT_MIX, type PartMix } from '../audio/mixer';
import { isAppleTouch, keepAudible, releaseAudible } from '../audio/ios-audio';
import { AudioBlockedError, DEFAULT_METRONOME, Player, unlockAudio, type AudioBackend, type MetronomeSettings } from '../audio/player';
import { offlineSampleDecoder, prefetchSamples, sampleFilesFor } from '../audio/samples';
import { waitAtMost } from '../audio/prepare';
import { LoadingTracker, loadingBar, type LoadingTask } from './loading-bar';
import { retryImport } from './retry-import';
import { scoreNotes, withoutScoreNotes } from '../notation/score-notes';
import { getLocale, t, type MessageKey } from '../i18n';
import { withNoteNames } from '../notation/note-names';
import { PITCH_GAME_PATH, PitchGame, gameFeedback } from '../tuner/pitch-game';
import { createPitchGameMask } from './pitch-game-mask';
import { buildPitchResultLink, readPitchResultLink } from '../share/pitch-game-result';
import { createTunerPanel } from './tuner-panel';
import { createPitchGraph } from './pitch-graph';
import { browserCaptureDeps } from '../tuner/capture';
import { targetAt, type TunerTarget } from '../tuner/target';
import { planScoreTap } from './note-tap';
import { ReferenceTone } from '../audio/reference-tone';
import { ImportError, detectFormat, openScore, parseMusicXml } from '../import';
import { TRANSPOSE_LIMIT, firstKeyFifths, keyName, transposeMusicXml } from '../import/transpose';
import type { NotationLayout, NotationView } from '../notation/osmd-view';
import type { Part, Score } from '../model/score';
import {
  buildTimeline,
  activeEventsUntil,
  loopRangeForMeasures,
  measureInstanceAt,
  stepMeasure,
  tempoHeardAt,
  type PlaybackTimeline,
} from '../timeline/timeline';
import { deviceLibrary, songId, type SavedSong } from '../library/library';
import { clearPreferences, loadPreferences, matchVoice, savePreferences } from './preferences';
import { buildShareFile, isShareFile, scoreFromShareFile, shareFileName } from '../share/share-file';
import { MAX_LINK_END, linkEnd, buildScoreLink, decodeScore, encodeScore, joinParts, keepParts, hasScoreInFragment, pieceIdFor, shareMessage as buildShareMessage, type DecodedLink, type PieceInfo } from '../share/link';
import { nextAb, type AbStage } from './ab-loop';
import { iconSvg, type IconName } from './icons';
import { type InstallPromptEvent, installSnoozed, isInstalled, snoozeInstall } from './install';
import { compactPartName, displayPartName, emphasizedPartIds, isVoiceOn, shortPartName, voiceColumns, leadVoices, modeAfterVoiceTap, shownPartIds, toggleMode, toggleVoice, voiceMix, type VoiceChoice, type VoiceMode, voiceInitials, voiceKind, type InstrumentSetting } from './voice-select';
import { readMoreArt } from './read-more-art';
import { TEMPO_MAX, TEMPO_MIN, parseSettings, serializeSettings, type RehearsalSettings } from './url-state';
import { FLING_MIN_SPEED, flingDistance, flingDone, flingTravel, releaseSpeed, spinUpAt, spinUpDone } from '../notation/flow';

export const DEMO_SCORE_URL = 'scores/demo-satb.musicxml';
/** Stop showing the background loading bar if a download hangs. */
const SOUND_TIMEOUT_MS = 15000;
/** How far a finger moves sideways before it drags the score instead of tapping. */
const DRAG_START_PX = 10;

interface State {
  score?: Score;
  timeline?: PlaybackTimeline;
  player?: Player;
  view?: NotationView;
  mix: Record<string, PartMix>;
  /** Chosen voices; empty means all. */
  voices: string[];
  /** Instrumental parts (piano, organ…) heard and shown. */
  instrumentsOn: boolean;
  /** Per instrument, from the settings sheet; saved with the song. */
  instrumentSettings: Record<string, InstrumentSetting>;
  metronome: MetronomeSettings;
  /** What the chosen voices do: highlight them, or show and play only them. */
  mode: VoiceMode;
  noteNames: boolean;
  /** Link-only override, distinct from the device preference. */
  noteNamesOverride?: boolean;
  /** Panel visibility, distinct from microphone capture. */
  tunerOn: boolean;
  tunerRequested?: boolean;
  hearOthers: boolean; // "Ouvir outras vozes" with "Só a minha voz"
  layout: NotationLayout;
  tempo: number; // percent
  loop: { from: number; to: number; on: boolean }; // measure indices
  scorePath?: string; // bundled score path, kept in the address
  xml?: string; // MusicXML of the open score (transposed when asked), for the share link
  originalXml?: string; // as opened, before any transposition
  transpose: number; // semitones, -12 to 12
  fromLink: boolean; // the score came from the address fragment
  songId?: string; // its entry in Minhas músicas, when saved
  piece?: PieceInfo; // a score from links with only some of its parts
  isDemo: boolean;
  starting: boolean;
  seeking: boolean;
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

export interface TrainerOptions {
  /** Page address query string, for score, voice, tempo and loop. */
  search: string;
  /** Page address fragment; a score link carries the score here. */
  hash?: string;
  /** Builds the audio backend; context is an AudioContext unlocked in the tap. */
  backend?: (context?: AudioContext) => Promise<AudioBackend>;
  /** Called with the new query string and fragment when they should change. */
  onAddressChange?: (search: string, hash: string) => void;
  /** Place in the page header for the score title and the ⋮ menu button. */
  headerSlot?: HTMLElement;
  /** Page parts moved to the end of the ⋮ menu (language, notices). */
  menuExtras?: HTMLElement[];
}

export function mountTrainer(root: HTMLElement, options: TrainerOptions): Trainer {
  const initial = parseSettings(options.search);
  // What this singer likes, remembered on the phone across songs.
  let prefs = loadPreferences();
  // What is still loading (the score, its drawing, the audio, the sounds),
  // shown by a thin bar at the top. While a score loads, a tap on play waits
  // for it and starts by itself, with no error.
  const loading = new LoadingTracker();
  const progressBar = loadingBar(loading, () => t('loading.label'));
  let scoreTask: LoadingTask | undefined;
  let playQueued = false;
  // The last score asked for could not be opened (no 'Carregando' title then).
  let loadFailed = false;
  const state: State = {
    mix: {},
    voices: [],
    instrumentsOn: prefs.instrumentsOn ?? true,
    hearOthers: prefs.hearOthers ?? false,
    noteNames: initial.noteNames ?? (prefs.noteNames === true),
    noteNamesOverride: initial.noteNames,
    tunerRequested: initial.tuner,
    tunerOn: initial.tuner ?? (prefs.tuner === true),
    instrumentSettings: {},
    metronome: { ...DEFAULT_METRONOME, ...prefs.metronome },
    mode: 'none',
    layout: 'flow',
    transpose: 0,
    tempo: initial.tempo ?? 100,
    loop: { from: 0, to: 0, on: false },
    isDemo: !initial.score,
    fromLink: false,
    starting: false,
    seeking: false,
  };
  let game: PitchGame | undefined;
  let sharedGameResult = readPitchResultLink(options.search);
  let includeShareSettings = false;
  let makingPdf = false; // a PDF is being made
  let abStart: number | null = null; // A marked, waiting for B (measure index)
  let pending: RehearsalSettings | undefined = initial; // applied once the score loads
  const createBackend = options.backend ?? (async (context?: AudioContext) => (await retryImport(() => import('../audio/tone-backend'))).createToneBackend(context));

  // ---- Elements -----------------------------------------------------------
  // The screen keeps only what singers use while rehearsing; opening files,
  // sharing, downloading and the view choice live in the ⋮ menu.
  const header = el('section', { class: 'score-header' });
  const titleRow = el('div', { class: 'title-row' });
  const title = el('h1', { class: 'score-title' });
  const menuButton = el('button', { type: 'button', class: 'icon-button menu-button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': 'chorus-menu' });
  const menu = el('div', { class: 'menu', role: 'menu', id: 'chorus-menu', hidden: '' });
  const fileInput = el('input', { type: 'file', accept: '.musicxml,.xml,.mxl,.mscz,.html,.htm,application/vnd.recordare.musicxml+xml,application/vnd.recordare.musicxml', class: 'visually-hidden', id: 'file-input', tabindex: '-1' });
  // Top of the menu: the score's full title, composer and where it came from.
  const menuScore = el('div', { class: 'menu-score' });
  const menuScoreTitle = el('p', { class: 'menu-score-title' });
  const byline = el('p', { class: 'score-byline' });
  const notice = el('p', { class: 'notice' });
  menuScore.append(menuScoreTitle, byline, notice);
  // PDF of the chosen voices: beside the voices when upright; with the phone
  // held sideways the left column has no room for it, so it is here.
  const pdfItem = el('button', { type: 'button', role: 'menuitem', class: 'menu-item menu-sideways-only' });
  // Minhas músicas at the top of the menu: the three songs used last (other
  // than the one open), then the whole list, kept on this device.
  const menuSongs = el('div', { class: 'menu-songs', role: 'group' });
  const recentSongs = el('div', { class: 'menu-recent' });
  const libraryItem = el('button', { type: 'button', role: 'menuitem', class: 'menu-item in-header', 'aria-controls': 'library-sheet' });
  menuSongs.append(recentSongs, libraryItem);
  const exerciseLabel = el('p', { class: 'menu-heading', id: 'exercise-label' });
  const exerciseGroup = el('div', { role: 'group', 'aria-labelledby': 'exercise-label', class: 'menu-group' });
  const exercises = [
    { label: 'exercise.scale', path: 'scores/exercise-long-scale.musicxml' },
    { label: 'exercise.five', path: 'scores/exercise-five-notes.musicxml' },
    { label: 'exercise.arpeggio', path: 'scores/exercise-arpeggio.musicxml' },
  ] as const;
  const exerciseButtons = exercises.map((exercise) => {
    const button = el('button', { type: 'button', role: 'menuitem', class: 'menu-item' });
    button.addEventListener('click', () => {
      closeMenu();
      void loadUrl(exercise.path, false);
    });
    exerciseGroup.append(button);
    return button;
  });
  const graphItem = el('button', { type: 'button', role: 'menuitem', class: 'menu-item' });
  graphItem.addEventListener('click', () => {
    closeMenu();
    stopPlayback();
    tunerPanel.setVisible(false);
    pitchGraph.open();
  });
  exerciseGroup.append(graphItem);
  const gamesLabel = el('p', { class: 'menu-heading' });
  const gameItem = el('button', { type: 'button', role: 'menuitem', class: 'menu-item' });
  gameItem.addEventListener('click', () => {
    closeMenu();
    void loadUrl(PITCH_GAME_PATH, false);
  });
  const menuTitle = el('p', { class: 'menu-heading menu-title in-header' });
  const openItem = el('button', { type: 'button', role: 'menuitem', class: 'menu-item in-header' });
  const openHint = el('span', { class: 'hint menu-hint in-header' });
  const shareButton = el('button', { type: 'button', role: 'menuitem', class: 'menu-item in-header' });
  const downloadItem = el('button', { type: 'button', role: 'menuitem', class: 'menu-item in-header' });
  // A page to send as a document, for scores too long for a link.
  const shareFileItem = el('button', { type: 'button', role: 'menuitem', class: 'menu-item' });
  // A sheet with the link as QR codes, to print and hand out.
  const qrItem = el('button', { type: 'button', role: 'menuitem', class: 'menu-item' });
  // Transposition for the conductor: half a tone down or up at a time, with
  // the resulting key; the shared link, PDF and MusicXML carry it.
  const transposeLabel = el('p', { class: 'menu-heading', id: 'transpose-label' });
  const transposeRow = el('div', { class: 'transpose-row', role: 'group', 'aria-labelledby': 'transpose-label' });
  const transposeDown = el('button', { type: 'button', role: 'menuitem', class: 'transpose-step' }, '−');
  const transposeValue = el('output', { class: 'transpose-value', 'aria-live': 'polite' });
  const transposeUp = el('button', { type: 'button', role: 'menuitem', class: 'transpose-step' }, '+');
  transposeRow.append(transposeDown, transposeValue, transposeUp);
  const transposeReset = el('button', { type: 'button', role: 'menuitem', class: 'menu-item transpose-reset' });
  const layoutLabel = el('p', { class: 'menu-heading', id: 'layout-label' });
  const layoutButtons = el('div', { role: 'group', 'aria-labelledby': 'layout-label', class: 'menu-group' });
  // "Instalar o Chorus neste aparelho", while it can be installed.
  const installItem = el('button', { type: 'button', role: 'menuitem', class: 'menu-item', hidden: '' });
  const menuExtras = el('div', { class: 'menu-extras' });
  menuExtras.append(...(options.menuExtras ?? []));
  const aboutItem = el('button', { type: 'button', role: 'menuitem', class: 'menu-item', 'aria-controls': 'about-sheet' });
  menu.append(menuSongs, exerciseLabel, exerciseGroup, gamesLabel, gameItem, menuScore, pdfItem, menuTitle, openItem, openHint, shareButton, shareFileItem, qrItem, downloadItem, transposeLabel, transposeRow, transposeReset, layoutLabel, layoutButtons, installItem, menuExtras, aboutItem);
  // On a computer the header has room: Minhas músicas and the conductor's
  // tools sit in it as buttons, and the ⋮ menu keeps the rest (styles.css
  // shows them only on a wide screen with a mouse).
  const deskTools = el('div', { class: 'desk-tools' });
  const deskButtons = [libraryItem, openItem, shareButton, downloadItem].map((item) => {
    const button = el('button', { type: 'button', class: 'desk-tool' });
    button.addEventListener('click', () => item.click());
    deskTools.append(button);
    return { button, item };
  });
  /** Copies each menu entry's icon, words and state onto its header button. */
  function renderDeskTools(): void {
    for (const { button, item } of deskButtons) {
      button.innerHTML = item.innerHTML;
      button.disabled = item.disabled;
    }
    // "Outras músicas…" in the menu is "Minhas músicas" here.
    const library = deskButtons[0]!.button.querySelector('span');
    if (library) library.textContent = t('library.button');
  }
  if (options.headerSlot) options.headerSlot.append(title, deskTools, menuButton, menu, fileInput);
  else titleRow.append(title, menuButton, menu, fileInput);
  const sharePanel = el('div', { class: 'share-panel', hidden: '' });
  const shareMessage = el('p', { 'aria-live': 'polite' });
  const shareField = el('input', { type: 'text', readonly: '', class: 'share-field', hidden: '' });
  const shareNote = el('p', { class: 'hint' });
  sharePanel.append(shareMessage, shareField, shareNote);
  const status = el('p', { class: 'status', role: 'status' });
  // Messages that stay on screen (status, share and loop notes) keep how to
  // write them, so a change of language rewrites them at once.
  const liveTexts = new Map<HTMLElement, () => string>();
  function say(node: HTMLElement, render: (() => string) | null): void {
    if (render) liveTexts.set(node, render);
    else liveTexts.delete(node);
    node.textContent = render ? render() : '';
  }
  header.append(...(options.headerSlot ? [] : [titleRow]), sharePanel, status);

  // Voice buttons with full names in a compact grid; beside them, the
  // individual-part view and the PDF of the chosen voices.
  const voiceSection = el('section', { class: 'voice-picker' });
  const voiceLabel = el('span', { id: 'voice-label', class: 'visually-hidden' });
  const voiceButtons = el('div', { class: 'chips', role: 'group', 'aria-labelledby': 'voice-label' });
  const onlyMineButton = el('button', { type: 'button', class: 'chip toggle control-button only-mine', 'aria-pressed': 'false' });
  const highlightButton = el('button', { type: 'button', class: 'chip toggle control-button highlight-mine', 'aria-pressed': 'false' });
  const pdfButton = el('button', { type: 'button', class: 'chip control-button pdf-button' });
  const instrumentsButton = el('button', { type: 'button', class: 'chip toggle control-button instruments-button', 'aria-pressed': 'true', hidden: '' });
  // Two rows: the singer's voice on top, the controls below (each an icon
  // and a word).
  const controlRow = el('div', { class: 'control-row', role: 'group' });
  controlRow.append(highlightButton, onlyMineButton, instrumentsButton, pdfButton);
  voiceSection.append(voiceLabel, voiceButtons, controlRow);

  const notation = el('section', { class: 'panel notation' });
  const notationStatus = el('p', { class: 'hint' });
  // The frame holds the score and, in flow layout, the fixed playhead line.
  const sheetFrame = el('div', { class: 'sheet-frame' });
  const sheet = el('div', { class: 'sheet' });
  const playhead = el('div', { class: 'playhead', 'aria-hidden': 'true' });
  const gameMask = createPitchGameMask();
  sheetFrame.append(sheet, playhead, gameMask.element);
  const scoreAndTuner = el('div', { class: 'score-and-tuner' });
  const gamePanel = el('section', { class: 'pitch-game-panel', hidden: '' });
  const gameCount = el('strong', { class: 'game-count', 'aria-live': 'polite' });
  const gameHint = el('span', { class: 'game-hint' });
  const gameResult = el('strong', { class: 'game-result', role: 'status', hidden: '' });
  const gameReplay = el('button', { type: 'button', class: 'button game-replay', hidden: '' });
  gameReplay.addEventListener('click', () => {
    if (!game || scoreTask || state.starting) return;
    stopPlayback();
    void togglePlay();
  });
  const gameReceived = el('p', { class: 'game-shared-result', hidden: '' });
  const gameShareRow = el('div', { class: 'game-share-row', hidden: '' });
  const gameShareLink = el('input', { type: 'text', readonly: '', class: 'share-field' });
  const gameShareButton = el('button', { type: 'button', class: 'button' });
  const gameShareStatus = el('span', { class: 'hint', role: 'status' });
  gameShareLink.addEventListener('click', () => gameShareLink.select());
  gameShareButton.addEventListener('click', async () => {
    if (!game?.finished) return;
    const link = gameShareLink.value;
    const message = t('game.shareMessage', { score: game.score, total: game.total }) + '\n' + link;
    try {
      if (typeof navigator.share === 'function') {
        try { await navigator.share({ title: t('game.title'), text: message }); return; }
        catch (error) { if ((error as DOMException)?.name === 'AbortError') return; }
      }
      await navigator.clipboard.writeText(message);
      if (game?.finished && gameShareLink.value === link) gameShareStatus.textContent = t('game.shareCopied');
    } catch {
      if (game?.finished && gameShareLink.value === link) {
        gameShareLink.select();
        gameShareStatus.textContent = t('share.manual');
      }
    }
  });
  gameShareRow.append(gameShareLink, gameShareButton, gameShareStatus);
  gamePanel.append(gameCount, gameHint, gameReceived, gameResult, gameReplay, gameShareRow);

  function renderGame(): void {
    gamePanel.hidden = !game;
    sheetFrame.classList.toggle('pitch-game-frame', !!game);
    gameMask.update(game, currentMs());
    if (!game) return;
    const count = t('game.count', { score: game.score, total: game.total });
    if (gameCount.textContent !== count) gameCount.textContent = count;
    const hint = t('game.instructions');
    if (gameHint.textContent !== hint) gameHint.textContent = hint;
    gameHint.hidden = game.finished;
    gameResult.hidden = !game.finished;
    const result = game.finished ? t(gameFeedback(game.score, game.total)) : '';
    if (gameResult.textContent !== result) gameResult.textContent = result;
    gameReplay.hidden = !game.started;
    gameReplay.disabled = state.starting || !!scoreTask;
    const replay = t(game.finished ? 'game.replay' : 'game.restart');
    gameReceived.hidden = !sharedGameResult || game.started || sharedGameResult.total !== game.total;
    const received = gameReceived.hidden ? '' : t('game.sharedResult', { score: sharedGameResult!.score, total: sharedGameResult!.total });
    if (gameReceived.textContent !== received) gameReceived.textContent = received;
    gameShareRow.hidden = !game.finished;
    if (game.finished) {
      const link = buildPitchResultLink(location.href, game.score, game.total);
      if (gameShareLink.value !== link) { gameShareLink.value = link; gameShareStatus.textContent = ''; }
      gameShareLink.setAttribute('aria-label', t('game.resultLink'));
      gameShareButton.textContent = t('game.shareResult');
    } else {
      gameShareLink.value = '';
      gameShareStatus.textContent = '';
    }
    if (gameReplay.textContent !== replay) gameReplay.textContent = replay;
  }
  // One physical Web Audio context for playback and mic analysis. The mic
  // owns only its stream and filters, never the shared speaker context.
  let audioContext: AudioContext | undefined;
  let tunerMonitorMuted = false;
  let tappedNote: { target: Extract<TunerTarget, { kind: 'note' }>; timeline: PlaybackTimeline } | undefined;
  const tunerPanel = createTunerPanel(() => {
    const ms = currentMs();
    return {
      target: !state.player?.playing && tappedNote && tappedNote.timeline === state.timeline ? tappedNote.target
        : targetAt(state.timeline, ms, voiceParts().map((part) => part.id), state.voices),
      score: state.score, ms, playing: state.player?.playing ?? false,
      tempoFactor: state.player?.tempoFactor ?? state.tempo / 100,
      pitchGame: !!game,
    };
  }, {
    ...browserCaptureDeps,
    ownsContext: false,
    context: () => {
      audioContext ??= unlockAudio();
      if (!audioContext) throw new AudioBlockedError();
      return audioContext;
    },
  }, (muted) => {
    tunerMonitorMuted = muted;
    state.player?.setMonitorMuted(muted);
  }, (snapshot, inTune) => {
    if (!game || !snapshot.playing || document.hidden || state.starting) {
      if (game?.interrupt()) renderGame();
      return;
    }
    if (!tunerPanel.captureActive()) {
      state.player?.pause();
      if (game.interrupt()) renderGame();
      say(status, () => t('game.micRequired'));
      renderTransport();
      releaseAudible();
      return;
    }
    if (game.sample(snapshot.ms, snapshot.target.kind === 'note' ? snapshot.target.eventId : undefined, inTune)) renderGame();
  });
  const pitchGraph = createPitchGraph(() => {
    tunerPanel.setVisible(state.tunerOn);
    menuButton.focus();
  });
  const referenceTone = new ReferenceTone((playing, latency) => {
    tunerPanel.setReferencePlaying(playing, latency);
    if (!playing && !state.player?.playing && !state.starting) releaseAudible();
  }, error => {
    console.error(error);
    say(status, () => error instanceof AudioBlockedError ? t('error.audioBlocked') : t('error.audio'));
  });
  function clearTappedNote(): void {
    tappedNote = undefined;
    referenceTone.stop();
  }
  function cancelPendingOnHide(): void {
    referenceTone.close();
    if (game && state.player?.playing) {
      state.player.pause();
      game.interrupt();
      renderGame();
      releaseAudible();
      renderTransport();
    }
    if (state.starting || playQueued) {
      ++startRequest;
      state.starting = false;
      playQueued = false;
      state.player?.pause();
      releaseAudible();
      renderTransport();
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelPendingOnHide();
  });
  window.addEventListener('pagehide', cancelPendingOnHide);
  scoreAndTuner.append(sheetFrame, tunerPanel.element);
  notation.append(notationStatus, gamePanel, scoreAndTuner);

  // Rehearsal settings (tempo, passage, voice volumes) open in a sheet above
  // the transport bar from its settings button.
  const settingsSheet = el('section', { class: 'settings-sheet', id: 'settings-sheet', hidden: '', 'aria-labelledby': 'settings-title' });
  const settingsHead = el('div', { class: 'settings-head' });
  const settingsTitle = el('h2', { id: 'settings-title' });
  const settingsClose = el('button', { type: 'button', class: 'icon-button' });
  settingsHead.append(settingsTitle, settingsClose);

  const practice = el('div', { class: 'practice' });
  const practiceTitle = el('h3');
  const tempoRow = el('div', { class: 'row' });
  const tempoLabel = el('label', { for: 'tempo' });
  const tempoValue = el('output', { for: 'tempo', class: 'value' });
  tempoRow.append(tempoLabel, tempoValue);
  const tempoInput = el('input', { type: 'range', id: 'tempo', min: String(TEMPO_MIN), max: '150', step: '5' });
  const tempoEnds = el('div', { class: 'row hint' });
  const tempoSlower = el('span');
  const tempoReset = el('button', { type: 'button', class: 'link' });
  const tempoFaster = el('span');
  tempoEnds.append(tempoSlower, tempoReset, tempoFaster);
  const loopLabel = el('strong', { class: 'loop-label' });
  const loopRow = el('div', { class: 'loop-row' });
  const loopFromLabel = el('label', { for: 'loop-from' });
  const loopFrom = el('select', { id: 'loop-from' });
  const loopToLabel = el('label', { for: 'loop-to' });
  const loopTo = el('select', { id: 'loop-to' });
  const loopToggle = el('button', { type: 'button', class: 'toggle', 'aria-pressed': 'false' });
  loopRow.append(loopFromLabel, loopFrom, loopToLabel, loopTo, loopToggle);
  const loopStatus = el('p', { class: 'hint', 'aria-live': 'polite' });
  // When the file gives no tempo, the app plays it at MusicXML's default.
  const tempoNoMark = el('p', { class: 'hint tempo-no-mark', hidden: '' });
  const noteNamesRow = el('label', { class: 'check' });
  const noteNamesBox = el('input', { type: 'checkbox', id: 'note-names' });
  const noteNamesText = el('span');
  noteNamesRow.append(noteNamesBox, noteNamesText);
  const tunerRow = el('label', { class: 'check' });
  const tunerBox = el('input', { type: 'checkbox', id: 'show-tuner', 'aria-controls': 'tuner-panel' });
  const tunerText = el('span');
  tunerRow.append(tunerBox, tunerText);
  const shareSettingsRow = el('label', { class: 'check' });
  const shareSettingsBox = el('input', { type: 'checkbox', id: 'share-settings' });
  const shareSettingsText = el('span');
  shareSettingsRow.append(shareSettingsBox, shareSettingsText);
  shareSettingsBox.addEventListener('change', () => { includeShareSettings = shareSettingsBox.checked; });
  practice.append(practiceTitle, tempoRow, tempoInput, tempoEnds, tempoNoMark, loopLabel, loopRow, loopStatus, noteNamesRow, tunerRow, shareSettingsRow);

  const mixer = el('div', { class: 'mixer' });
  const mixerTitle = el('h3');
  const mixerRows = el('div', { class: 'mixer-rows' });
  const soundNote = el('p', { class: 'hint' });
  // Instruments, when the score has any: volume, Tocar, Mostrar na partitura.
  const instrumentRows = el('div', { class: 'instrument-settings', hidden: '' });
  const instrumentTitle = el('h3');
  const instrumentHint = el('p', { class: 'hint' });
  const instrumentList = el('div', { class: 'instrument-list' });
  instrumentRows.append(instrumentTitle, instrumentHint, instrumentList);
  mixer.append(mixerTitle, mixerRows, instrumentRows, soundNote);
  // Last setting, off at first: hear the other voices, softer, with
  // "Só a minha voz", which still draws only the singer's voice.
  const hearOthersRow = el('label', { class: 'check hear-others' });
  const hearOthersBox = el('input', { type: 'checkbox', id: 'hear-others' });
  const hearOthersText = el('span');
  hearOthersRow.append(hearOthersBox, hearOthersText);
  const hearOthersHint = el('p', { class: 'hint' });
  mixer.append(hearOthersRow, hearOthersHint);
  // Forget the voice and settings remembered across songs.
  const resetPrefs = el('button', { type: 'button', class: 'button reset-prefs' });
  const resetPrefsNote = el('p', { class: 'hint', 'aria-live': 'polite' });
  mixer.append(resetPrefs, resetPrefsNote);
  // Sobre esta partitura: who wrote it, its rights, and the long notes
  // written on the staff that the drawn score leaves out (score-notes.ts).
  const scoreInfo = el('div', { class: 'score-info', hidden: '' });
  const scoreInfoTitle = el('h3');
  const scoreInfoList = el('div', { class: 'score-info-list' });
  scoreInfo.append(scoreInfoTitle, scoreInfoList);
  settingsSheet.append(settingsHead, practice, mixer, scoreInfo);

  // Minhas músicas: a sheet like the settings, one big row per song.
  const librarySheet = el('section', { class: 'settings-sheet library-sheet', id: 'library-sheet', hidden: '', 'aria-labelledby': 'library-title' });
  const libraryHead = el('div', { class: 'settings-head' });
  const libraryTitle = el('h2', { id: 'library-title' });
  const libraryClose = el('button', { type: 'button', class: 'icon-button' });
  libraryHead.append(libraryTitle, libraryClose);
  const libraryNote = el('p', { class: 'hint' });
  const libraryList = el('ul', { class: 'library-list' });
  librarySheet.append(libraryHead, libraryList, libraryNote);

  // Sobre o Chorus: what it is, who made it, the code, the licences.
  const REPOSITORY = 'https://github.com/lucasbellinaso/chorus';
  const aboutSheet = el('section', { class: 'settings-sheet about-sheet', id: 'about-sheet', hidden: '', 'aria-labelledby': 'about-title' });
  const aboutHead = el('div', { class: 'settings-head' });
  const aboutTitle = el('h2', { id: 'about-title' });
  const aboutClose = el('button', { type: 'button', class: 'icon-button' });
  aboutHead.append(aboutTitle, aboutClose);
  const aboutBrand = el('div', { class: 'about-brand' });
  const aboutName = el('p', { class: 'about-name' }, 'Chorus');
  const aboutTagline = el('p', { class: 'about-tagline' });
  aboutBrand.append(el('img', { src: './icons/chorus-192.png', alt: '', width: '72', height: '72' }), el('div', {}));
  aboutBrand.lastElementChild!.append(aboutName, aboutTagline);
  const aboutText = el('p');
  const aboutAuthor = el('p', { class: 'about-author' });
  const link = (href: string) => el('a', { href, target: '_blank', rel: 'noopener', class: 'about-link' });
  const aboutCode = link(REPOSITORY);
  const aboutIssue = link(`${REPOSITORY}/issues`);
  const aboutLicense = el('p', { class: 'hint' });
  const aboutGpl = link(`${REPOSITORY}/blob/main/LICENSE`);
  const aboutNotices = el('a', { href: './THIRD-PARTY-NOTICES.txt', target: '_blank', rel: 'noopener', class: 'about-link' });
  const aboutVersion = el('p', { class: 'hint about-version' });
  aboutSheet.append(aboutHead, aboutBrand, aboutText, aboutAuthor, aboutCode, aboutIssue, aboutLicense, aboutGpl, aboutNotices, aboutVersion);

  // Asked when a new song opens from a link or a file: keep it on the phone?
  // It sits over the bottom of the score and does not stop playback.
  const savePrompt = el('div', { class: 'save-prompt', role: 'dialog', 'aria-live': 'polite', hidden: '' });
  const savePromptText = el('p');
  const saveYes = el('button', { type: 'button', class: 'button primary' });
  const saveNo = el('button', { type: 'button', class: 'button' });
  const savePromptButtons = el('div', { class: 'save-prompt-buttons' });
  savePromptButtons.append(saveNo, saveYes);
  savePrompt.append(savePromptText, savePromptButtons);

  // Invitation to install Chorus, in the same place, once a score is open.
  const installPrompt = el('div', { class: 'save-prompt install-prompt', role: 'dialog', 'aria-live': 'polite', hidden: '' });
  const installPromptText = el('p');
  const installYes = el('button', { type: 'button', class: 'button primary' });
  const installNo = el('button', { type: 'button', class: 'button' });
  const installButtons = el('div', { class: 'save-prompt-buttons' });
  installButtons.append(installNo, installYes);
  installPrompt.append(installPromptText, installButtons);

  // Fixed bar at the bottom of the screen with the controls used while singing.
  const bar = el('section', { class: 'transport-bar' });
  const seekRow = el('div', { class: 'seek-row' });
  const seek = el('input', { type: 'range', min: '0', max: '0', step: '10', value: '0', class: 'seek' });
  const position = el('output', { class: 'position' });
  const measureLabel = el('span', { class: 'measure-label' });
  const info = el('div', { class: 'bar-info' });
  info.append(measureLabel, position);
  seekRow.append(seek, info);
  const buttons = el('div', { class: 'transport' });
  const stopButton = el('button', { type: 'button', class: 'icon-button' });
  const prevButton = el('button', { type: 'button', class: 'icon-button' });
  const playButton = el('button', { class: 'play icon-button', type: 'button' });
  const nextButton = el('button', { type: 'button', class: 'icon-button' });
  const loopQuick = el('button', { type: 'button', class: 'toggle icon-button', 'aria-pressed': 'false' });
  const metronomeButton = el('button', { type: 'button', class: 'toggle icon-button', 'aria-pressed': 'false' });
  const settingsButton = el('button', { type: 'button', class: 'toggle icon-button', 'aria-pressed': 'false', 'aria-controls': 'settings-sheet' });
  buttons.append(stopButton, prevButton, playButton, nextButton, loopQuick, metronomeButton, settingsButton);
  bar.append(seekRow, buttons);

  // Diagnostics for testing on a phone: ?debug=fps shows frame rate, the
  // slowest frame and how often the score position moved back or stood still
  // while playing, measured over the last second.
  const debugFps = new URLSearchParams(options.search).get('debug') === 'fps';
  const fpsBox = el('div', { class: 'fps-box', 'aria-hidden': 'true' });
  // A score too long for one link: the conductor picks which voices and
  // instruments go in it, seeing the size as they tick.
  const splitSheet = el('section', { class: 'settings-sheet split-sheet', hidden: '', 'aria-labelledby': 'split-title' });
  const splitHead = el('div', { class: 'settings-head' });
  const splitTitle = el('h2', { id: 'split-title' });
  const splitClose = el('button', { type: 'button', class: 'icon-button' });
  splitHead.append(splitTitle, splitClose);
  const splitText = el('p');
  // "Enviar em 2 partes": groups of parts that each fit, made by Chorus.
  const splitAuto = el('div', { class: 'split-auto' });
  const splitStatus = el('p', { class: 'split-size', 'aria-live': 'polite' });
  // "Escolher partes": the conductor ticks the parts of one link.
  const splitChoose = el('button', { type: 'button', class: 'button split-choose', 'aria-expanded': 'false' });
  const splitManual = el('div', { class: 'split-manual', hidden: '' });
  const splitList = el('div', { class: 'split-list' });
  const splitSize = el('p', { class: 'split-size', 'aria-live': 'polite' });
  const splitSend = el('button', { type: 'button', class: 'button primary split-send' });
  splitManual.append(splitList, splitSize, splitSend);
  const splitFile = el('button', { type: 'button', class: 'button split-file' });
  splitSheet.append(splitHead, splitText, splitAuto, splitStatus, splitChoose, splitManual, splitFile);
  root.replaceChildren(pitchGraph.element, progressBar, header, voiceSection, notation, settingsSheet, librarySheet, splitSheet, aboutSheet, savePrompt, installPrompt, bar, ...(debugFps ? [fpsBox] : []));
  // When a link arrives cut (WhatsApp folds a long message under "Ler
  // mais"), a drawing shows where to tap instead of a paragraph of text.
  const linkHelp = el('section', { class: 'panel link-help', hidden: '', 'aria-live': 'polite' });
  const linkHelpTitle = el('h2');
  const linkHelpArt = el('div', { class: 'link-help-art' });
  const linkHelpText = el('p', { class: 'link-help-text' });
  const linkHelpShare = el('p', { class: 'hint' });
  linkHelp.append(linkHelpTitle, linkHelpArt, linkHelpText, linkHelpShare);
  notation.before(linkHelp);
  /** Shows or hides the help; the empty score box hides while it shows. */
  function showLinkHelp(on: boolean): void {
    linkHelp.hidden = !on;
    notation.hidden = on && !state.score;
    if (!on) return;
    linkHelpTitle.textContent = t('linkCut.title');
    linkHelpArt.innerHTML = readMoreArt({ readMore: t('linkCut.readMore'), title: t('linkCut.artTitle') }, t('linkCut.art'));
    linkHelpText.textContent = t('linkCut.text');
    linkHelpShare.textContent = t('linkCut.share');
  }
  document.body.classList.add('has-transport-bar');
  // The score box is sized to fit between the top of the window and this bar.
  const setBarHeight = () => document.documentElement.style.setProperty('--transport-height', `${bar.offsetHeight}px`);
  // A phone held sideways shows the voices by their initials in a narrow
  // column at the left (see styles.css).
  const sideQuery = typeof window.matchMedia === 'function' ? window.matchMedia('(orientation: landscape) and (max-height: 500px)') : null;
  const isSideLayout = () => sideQuery?.matches === true;
  const deskQuery = typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 1024px) and (pointer: fine)') : null;
  const isDeskLayout = () => deskQuery?.matches === true;
  setBarHeight();
  // The score box takes the height left between its top and the bar, so the
  // page itself does not scroll; in flow layout the score is then zoomed so
  // every shown staff fits that height.
  let sheetMax = 0;
  let refitTimer = 0;
  function fitSheet(): void {
    const top = sheet.getBoundingClientRect().top + window.scrollY;
    const available = Math.max(100, Math.floor(window.innerHeight - top - bar.offsetHeight - 8));
    if (Math.abs(available - sheetMax) < 2) return;
    const before = sheetMax;
    sheetMax = available;
    sheet.style.setProperty('--sheet-max', `${available}px`);
    scoreAndTuner.style.setProperty('--sheet-max', `${available}px`);
    if (before && state.view && state.layout === 'flow' && Math.abs(available - before) > 24) {
      window.clearTimeout(refitTimer);
      refitTimer = window.setTimeout(() => {
        state.view?.render();
        lastMeasure = -1;
        renderHighlight();
      }, 150);
    }
  }
  let lastVoiceWidth = 0;
  let lastSide = isSideLayout();
  let lastDesk = isDeskLayout();
  const onLayoutChange = () => {
    if (isSideLayout() !== lastSide || isDeskLayout() !== lastDesk) {
      lastDesk = isDeskLayout();
      lastSide = isSideLayout();
      fitVoiceNames();
    }
    setBarHeight();
    if (Math.abs(voiceSection.clientWidth - lastVoiceWidth) > 4) {
      lastVoiceWidth = voiceSection.clientWidth;
      fitVoiceNames();
    }
    fitSheet();
  };
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(onLayoutChange);
    for (const node of [bar, header, voiceSection, notationStatus, gamePanel, ...(options.headerSlot ? [options.headerSlot] : [])]) observer.observe(node);
  }
  window.addEventListener('resize', onLayoutChange);
  sideQuery?.addEventListener?.('change', onLayoutChange);
  fitSheet();

  // ---- Mix and voice ------------------------------------------------------
  function getMix(partId: string): PartMix {
    return state.player?.getMix(partId) ?? state.mix[partId] ?? { ...DEFAULT_MIX };
  }

  function setMix(partId: string, change: Partial<PartMix>, render = true): void {
    state.mix[partId] = { ...getMix(partId), ...change };
    state.player?.setMix(partId, change);
    if (render) renderMixer();
  }

  const voiceParts = () => (state.score?.parts ?? []).filter((p) => p.kind !== 'instrument');
  const instrumentIds = () => (state.score?.parts ?? []).filter((p) => p.kind === 'instrument').map((p) => p.id);

  /** Parts not dimmed (see emphasizedPartIds); null for none dimmed. */
  function emphasized(): string[] | null {
    return emphasizedPartIds(voiceChoice());
  }

  function voiceChoice(): VoiceChoice {
    return { voiceIds: voiceParts().map((p) => p.id), instrumentIds: instrumentIds(), selected: state.voices, mode: state.mode, instrumentsOn: state.instrumentsOn, instrumentSettings: state.instrumentSettings, hearOthers: state.hearOthers };
  }

  /** Parts drawn on screen, and put in the PDF; null when that is every part. */
  function shownParts(): string[] | null {
    return shownPartIds(voiceChoice());
  }

  /** Voice volumes and mutes for the current choice (see voiceMix). */
  function applyVoiceMix(): void {
    for (const [id, mix] of Object.entries(voiceMix(voiceChoice()))) setMix(id, mix, false);
  }

  function setInstruments(on: boolean): void {
    state.instrumentsOn = on;
    applyVoiceMix();
    renderMixer();
    applyPartView();
    renderVoices();
  }

  /** Tap on a voice button: turns that voice on or off as "my voice". */
  function selectVoice(partId: string): void {
    clearTappedNote();
    const before = state.voices;
    state.voices = toggleVoice(before, partId, voiceParts().map((p) => p.id));
    state.mode = modeAfterVoiceTap(before, state.voices, state.mode);
    applyVoiceChoice();
    saveSettings();
    // The voice tapped on becomes the one chosen first in other songs.
    const part = state.voices.includes(partId) ? voiceParts().find((p) => p.id === partId) : undefined;
    if (part) prefs = savePreferences({ voice: { kind: voiceKind(part.name), name: part.name } });
    else if (state.voices.length === 0) prefs = savePreferences({ voice: undefined });
  }

  /** Tap on "Destacar minha voz" or "Só a minha voz". */
  function selectMode(tapped: Exclude<VoiceMode, 'none'>): void {
    state.mode = toggleMode(state.mode, tapped);
    applyVoiceChoice();
    if (state.mode !== 'none') prefs = savePreferences({ mode: state.mode });
  }

  /** Applies the voices and mode to the sound and the score. */
  function applyVoiceChoice(): void {
    applyVoiceMix();
    state.player?.setLeadVoices(leadVoices(voiceChoice()));
    state.view?.emphasizePart(emphasized());
    applyPartView();
    state.view?.followParts(state.voices);
    renderMixer();
    renderVoices();
    rememberChoices();
  }

  function applyPartView(): void {
    state.view?.showOnlyPart(shownParts());
    lastMeasure = -1;
    renderHighlight();
  }

  // ---- Tempo and loop -----------------------------------------------------
  function setTempo(percent: number): void {
    if (game) return;
    state.tempo = Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, Math.round(percent)));
    state.player?.setTempo(state.tempo / 100);
    renderPractice();
    saveSettings();
  }

  function applyLoop(): void {
    const { timeline, loop } = state;
    say(loopStatus, null);
    if (!timeline) return;
    if (!loop.on) {
      state.player?.setLoop(null);
      return;
    }
    const range = loopRangeForMeasures(timeline, loop.from, loop.to);
    if (!range) {
      say(loopStatus, () => t('loop.invalid'));
      state.player?.setLoop(null);
      return;
    }
    state.player?.setLoop(range);
  }

  function setLoop(change: Partial<State['loop']>): void {
    if (game) return;
    state.loop = { ...state.loop, ...change };
    if (state.loop.on) abStart = null;
    state.view?.markMeasures(state.loop.on ? { from: state.loop.from, to: state.loop.to } : abStart !== null ? { from: abStart, to: abStart } : null);
    applyLoop();
    renderPractice();
    renderTransport();
    saveSettings();
  }

  function saveSettings(): void {
    if (!options.onAddressChange || !state.score) return;
    const measures = state.score.measures;
    const settings: RehearsalSettings = { tempo: state.tempo, noteNames: state.noteNamesOverride, tuner: state.tunerRequested };
    if (state.scorePath && !state.isDemo) settings.score = state.scorePath;
    if (state.voices.length) settings.voices = state.voices;
    if (state.loop.on) settings.loop = { from: measures[state.loop.from]?.number ?? '', to: measures[state.loop.to]?.number ?? '' };
    const params = new URLSearchParams(location.search);
    if (!game || !sharedGameResult) params.delete('gameResult');
    options.onAddressChange(serializeSettings(settings, params.toString()), state.fromLink ? location.hash : '');
  }

  // ---- Rendering ----------------------------------------------------------
  function renderVoices(): void {
    const parts = voiceParts();
    voiceSection.hidden = !!game || (state.score?.parts.length ?? 0) === 0;
    instrumentsButton.hidden = instrumentIds().length === 0;
    instrumentsButton.innerHTML = iconSvg('piano');
    instrumentsButton.append(el('span', {}, t('voice.instruments')));
    instrumentsButton.setAttribute('aria-pressed', String(state.instrumentsOn));
    instrumentsButton.title = t('voice.instrumentsLabel');
    instrumentsButton.setAttribute('aria-label', t('voice.instrumentsLabel'));
    const choices = parts.map((p) => ({ id: p.id, label: displayPartName(p.name, (kind) => t(`voiceName.${kind}`)) }));
    voiceButtons.style.setProperty('--voice-columns', String(voiceColumns(choices.length)));
    const initials = voiceInitials(parts.map((p) => p.name));
    // Rows of the sideways column: the voices, Destacar, Só a minha,
    // Instrumentos when shown, and the ⋮ menu.
    document.documentElement.style.setProperty('--side-rows', String(parts.length + 3 + (instrumentsButton.hidden ? 0 : 1)));
    voiceButtons.replaceChildren(
      ...choices.map((choice, index) => {
        const pressed = isVoiceOn(state.voices, choice.id);
        const button = el('button', { type: 'button', class: 'chip', 'aria-pressed': String(pressed), 'aria-label': choice.label }, choice.label);
        button.dataset.name = choice.label;
        button.dataset.initial = initials[index] ?? choice.label;
        button.title = choice.label;
        button.addEventListener('click', () => selectVoice(choice.id));
        return button;
      }),
    );
    fitVoiceNames();
    // Short word on the button; the full meaning is its spoken label.
    for (const [button, icon, mode, label, title] of [
      [highlightButton, 'speaker', 'highlight', 'voice.highlight', 'voice.highlightLabel'],
      [onlyMineButton, 'solo', 'only', 'voice.onlyMineShort', 'voice.onlyMine'],
    ] as const) {
      button.innerHTML = iconSvg(icon);
      button.append(el('span', {}, t(label)));
      button.title = t(title);
      button.setAttribute('aria-label', t(title));
      button.setAttribute('aria-pressed', String(state.mode === mode && state.voices.length > 0));
      button.disabled = state.voices.length === 0;
    }
    controlRow.setAttribute('aria-label', t('voice.modeLabel'));
    pdfButton.innerHTML = iconSvg('pdf');
    pdfButton.append(el('span', {}, t('pdf.button')));
    pdfButton.setAttribute('aria-label', t('pdf.label'));
    pdfButton.title = t('pdf.label');
    pdfButton.disabled = !state.xml || makingPdf;
  }

  /** Key of the open score as the conductor reads it, e.g. "Lá maior". */
  function keyLabel(xml: string): string {
    const { fifths, mode } = firstKeyFifths(xml);
    const { tonic, minor } = keyName(fifths, mode);
    const letter = t(`note.${tonic[0] as 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B'}`);
    const name = `${letter}${tonic.slice(1).replace('#', '♯').replace('b', '♭')}`;
    return t(minor ? 'transpose.minor' : 'transpose.major', { tonic: name });
  }

  function renderTranspose(): void {
    transposeLabel.textContent = t('transpose.label');
    const n = state.transpose;
    const key = state.xml ? keyLabel(state.xml) : '';
    transposeValue.textContent = n === 0 ? `${t('transpose.original')} · ${key}` : `${n > 0 ? '+' : '−'}${Math.abs(n)} ${t(Math.abs(n) === 1 ? 'transpose.semitone' : 'transpose.semitones')} · ${key}`;
    transposeDown.setAttribute('aria-label', t('transpose.down'));
    transposeUp.setAttribute('aria-label', t('transpose.up'));
    transposeDown.disabled = !!game || !state.originalXml || n <= -TRANSPOSE_LIMIT;
    transposeUp.disabled = !!game || !state.originalXml || n >= TRANSPOSE_LIMIT;
    transposeReset.hidden = n === 0;
    menuItem(transposeReset, 'start', state.originalXml ? t('transpose.reset', { key: keyLabel(state.originalXml) }) : '');
  }

  /**
   * Transposes the open score by n semitones from its original: the drawn
   * score, the sound, the PDF, the download and the link all use the result.
   * Voices, modes, mix, tempo and passage stay as they are.
   */
  async function setTranspose(n: number): Promise<void> {
    if (game || !state.originalXml || !state.score) return;
    const target = Math.max(-TRANSPOSE_LIMIT, Math.min(TRANSPOSE_LIMIT, n));
    if (target === state.transpose) return;
    try {
      const xml = transposeMusicXml(state.originalXml, target);
      const score = parseMusicXml(xml);
      nameAddedParts(score);
      const position = state.player?.positionMs ?? restMs;
      ++startRequest;
      state.starting = false;
      clearTappedNote();
      state.player?.stop();
      state.transpose = target;
      state.xml = xml;
      state.score = score;
      state.timeline = buildTimeline(score);
      if (state.player) void prepareSounds(state.player);
      else prefetchSounds();
      state.player?.load(state.timeline, score.parts);
      for (const part of score.parts) state.player?.setMix(part.id, getMix(part.id));
      state.player?.setLeadVoices(leadVoices(voiceChoice()));
      applyLoop();
      if (position > 0) seekTo(position);
      renderTranspose();
      renderTransport();
      rememberChoices();
      await showNotation(xml, score);
      renderHighlight();
    } catch (error) {
      console.error(error);
      say(status, () => t('transpose.error'));
    }
  }

  /** Long voice names that do not fit their button get the short form. */
  function fitVoiceNames(): void {
    for (const button of voiceButtons.querySelectorAll<HTMLButtonElement>('button[data-name]')) {
      const name = button.dataset.name ?? '';
      if (isSideLayout()) {
        button.textContent = button.dataset.initial ?? name;
        continue;
      }
      button.textContent = name;
      if (!isDeskLayout() && button.clientWidth > 0 && button.scrollWidth > button.clientWidth + 1) button.textContent = shortPartName(name);
    }
    // Computer: buttons as wide as their names, on the controls' row. When
    // they don't fit one row, shorter names first; two rows only if still needed.
    if (isDeskLayout() && voiceRows() > 1) {
      // Long names (over 12 letters) first, all together so they match;
      // then every name, if the row still doesn't fit.
      const buttons = [...voiceButtons.querySelectorAll<HTMLButtonElement>('button[data-name]')];
      for (const long of [true, false]) {
        if (voiceRows() <= 1) break;
        for (const button of buttons) {
          const name = button.dataset.name ?? '';
          if (!long || name.length > 12) button.textContent = compactPartName(name);
        }
      }
    }
  }

  /** Rows the voice buttons take now. */
  function voiceRows(): number {
    const tops = new Set<number>();
    for (const button of voiceButtons.querySelectorAll<HTMLElement>('button')) if (button.offsetParent) tops.add(button.offsetTop);
    return tops.size;
  }

  function renderLayout(): void {
    layoutLabel.textContent = t('layout.label');
    const choices: NotationLayout[] = ['flow', 'page'];
    layoutButtons.replaceChildren(
      ...choices.map((layout) => {
        const button = el('button', { type: 'button', role: 'menuitemradio', class: 'menu-item', 'aria-checked': String(state.layout === layout) }, t(`layout.${layout}`));
        button.addEventListener('click', () => {
          closeMenu();
          void setLayout(layout);
        });
        return button;
      }),
    );
    sheetFrame.classList.toggle('flow', state.layout === 'flow');
  }

  async function setLayout(layout: NotationLayout): Promise<void> {
    if (layout === state.layout) return;
    state.layout = layout;
    renderLayout();
    if (!state.view) return;
    notationStatus.textContent = t('notation.loading');
    if (state.xml && state.score) await showNotation(state.xml, state.score);
    notationStatus.textContent = '';
    lastMeasure = -1;
    renderHighlight();
  }

  function setMetronome(change: Partial<MetronomeSettings>): void {
    state.metronome = { ...state.metronome, ...change };
    prefs = savePreferences({ metronome: { on: state.metronome.on, gain: state.metronome.gain } });
    state.player?.setMetronome(change);
  }

  /** Mixer row for the metronome: its own volume. */
  function metronomeRow(): HTMLElement {
    const row = el('div', { class: 'mixer-row metronome-row' });
    const name = el('span', { class: 'part-name' }, t('metronome.volume'));
    const slider = el('input', { type: 'range', min: '0', max: '100', step: '1', value: String(Math.round(state.metronome.gain * 100)), 'aria-label': t('metronome.volumeLabel') });
    slider.addEventListener('input', () => setMetronome({ gain: Number(slider.value) / 100 }));
    row.append(name, slider);
    return row;
  }

  function renderMixer(): void {
    const parts = (state.score?.parts ?? []).filter((p) => p.kind !== 'instrument');
    const instruments = (state.score?.parts ?? []).filter((p) => p.kind === 'instrument');
    instrumentRows.hidden = instruments.length === 0;
    instrumentTitle.textContent = t('instruments.title');
    instrumentHint.textContent = t('instruments.hint');
    instrumentList.replaceChildren(...instruments.map(instrumentRow));
    mixerRows.replaceChildren(
      ...parts.map((part) => {
        const mix = getMix(part.id);
        const row = el('div', { class: 'mixer-row' });
        // The voice by the same name as on its button (Contralto, not Alto).
        const label = partLabel(part.id);
        const name = el('span', { class: 'part-name' }, label);
        const slider = el('input', { type: 'range', min: '0', max: '100', step: '1', value: String(Math.round(mix.gain * 100)), 'aria-label': t('mixer.volume', { part: label }) });
        slider.addEventListener('input', () => setMix(part.id, { gain: Number(slider.value) / 100 }, false));
        slider.addEventListener('change', () => renderMixer());
        const mute = el('button', { type: 'button', class: 'toggle', 'aria-pressed': String(mix.mute), 'aria-label': t('mixer.muteLabel', { part: label }) }, t('mixer.mute'));
        mute.addEventListener('click', () => setMix(part.id, { mute: !getMix(part.id).mute }));
        const solo = el('button', { type: 'button', class: 'toggle', 'aria-pressed': String(mix.solo), 'aria-label': t('mixer.soloLabel', { part: label }) }, t('mixer.solo'));
        solo.addEventListener('click', () => setMix(part.id, { solo: !getMix(part.id).solo }));
        row.append(name, slider, mute, solo);
        return row;
      }),
      metronomeRow(),
    );
  }

  /**
   * An instrument in the settings: its volume, Tocar and Mostrar na
   * partitura, big enough to tap, for the conductor who plays along.
   */
  function instrumentRow(part: Part): HTMLElement {
    const mix = getMix(part.id);
    const own = state.instrumentSettings[part.id] ?? {};
    const shown = shownParts();
    const isShown = shown === null || shown.includes(part.id);
    const row = el('div', { class: 'instrument-row' });
    const head = el('div', { class: 'instrument-head' });
    head.append(el('span', { class: 'part-name' }, part.name));
    const slider = el('input', { type: 'range', min: '0', max: '100', step: '1', value: String(Math.round(mix.gain * 100)), 'aria-label': t('mixer.volume', { part: part.name }) });
    slider.addEventListener('input', () => setInstrumentSetting(part.id, { gain: Number(slider.value) / 100 }, false));
    slider.addEventListener('change', () => renderMixer());
    const play = el('button', { type: 'button', class: 'toggle instrument-toggle', 'aria-pressed': String(state.instrumentsOn && own.play !== false), 'aria-label': t('instruments.playLabel', { part: part.name }) }, t('instruments.play'));
    play.disabled = !state.instrumentsOn;
    play.addEventListener('click', () => setInstrumentSetting(part.id, { play: own.play === false }));
    const show = el('button', { type: 'button', class: 'toggle instrument-toggle', 'aria-pressed': String(state.instrumentsOn && isShown), 'aria-label': t('instruments.showLabel', { part: part.name }) }, t('instruments.show'));
    show.disabled = !state.instrumentsOn;
    show.addEventListener('click', () => setInstrumentSetting(part.id, { show: !isShown }));
    const toggles = el('div', { class: 'instrument-toggles' });
    // The chord symbols' part has no staff of its own to show or hide.
    toggles.append(...(part.generated ? [play] : [play, show]));
    row.append(head, slider, toggles);
    return row;
  }

  /** Changes one instrument's setting, then sound, score and the saved song. */
  function setInstrumentSetting(partId: string, change: InstrumentSetting, render = true): void {
    state.instrumentSettings = { ...state.instrumentSettings, [partId]: { ...state.instrumentSettings[partId], ...change } };
    if (render) applyVoiceChoice();
    else {
      applyVoiceMix();
      rememberChoices();
    }
  }

  function renderPractice(): void {
    practiceTitle.textContent = t('practice.title');
    tempoLabel.textContent = t('tempo.label');
    tempoValue.textContent = state.timeline ? t('tempo.valueBpm', { percent: state.tempo, bpm: heardBpm(currentMs()) }) : t('tempo.value', { percent: state.tempo });
    tempoNoMark.hidden = !state.score?.warnings.some((w) => w.code === 'no-tempo');
    tempoNoMark.textContent = t('tempo.noMark');
    tempoInput.value = String(state.tempo);
    tempoSlower.textContent = t('tempo.slower');
    tempoFaster.textContent = t('tempo.faster');
    tempoReset.textContent = t('tempo.reset');
    tempoReset.disabled = !!game || state.tempo === 100;
    tempoInput.disabled = loopFrom.disabled = loopTo.disabled = loopToggle.disabled = !!game;
    loopLabel.textContent = t('loop.label');
    loopFromLabel.textContent = t('loop.from');
    loopToLabel.textContent = t('loop.to');
    loopToggle.textContent = t('loop.toggle');
    loopToggle.setAttribute('aria-pressed', String(state.loop.on));
    const measures = state.score?.measures ?? [];
    if (loopFrom.options.length !== measures.length) {
      const options = () => measures.map((m) => el('option', { value: String(m.index) }, m.number || String(m.index + 1)));
      loopFrom.replaceChildren(...options());
      loopTo.replaceChildren(...options());
    }
    loopFrom.value = String(state.loop.from);
    loopTo.value = String(state.loop.to);

  }

  /** Icon button: the label is read by screen readers and shown on hover. */
  function setIcon(button: HTMLButtonElement, icon: IconName, label: string): void {
    if (button.dataset.icon !== icon) {
      button.innerHTML = iconSvg(icon);
      button.dataset.icon = icon;
    }
    button.setAttribute('aria-label', label);
    button.title = label;
  }

  /** Menu entry: icon plus its visible label. */
  function menuItem(button: HTMLButtonElement, icon: IconName, label: string): void {
    button.innerHTML = iconSvg(icon);
    button.append(el('span', {}, label));
  }

  function renderTransport(): void {
    const scoreLoading = !!scoreTask;
    const ready = (!!state.timeline || scoreLoading) && !state.starting;
    const playing = !!state.player?.playing;
    const playLabel = playQueued ? t('player.waitingToPlay') : state.starting ? t('player.audioLoading') : playing ? t('player.pause') : t('player.play');
    setIcon(playButton, playing ? 'pause' : 'play', playLabel);
    playButton.classList.toggle('busy', state.starting || playQueued);
    playButton.disabled = !ready;
    setIcon(stopButton, 'start', t('player.stop'));
    stopButton.disabled = !state.timeline;
    gameReplay.disabled = state.starting || !!scoreTask;
    setIcon(prevButton, 'prev', t('player.prevMeasure'));
    prevButton.disabled = !!game || !state.timeline;
    setIcon(nextButton, 'next', t('player.nextMeasure'));
    nextButton.disabled = !!game || !state.timeline;
    const stage: AbStage = state.loop.on ? 'on' : abStart !== null ? 'a' : 'off';
    const barName = (index: number) => state.score?.measures[index]?.number || String(index + 1);
    const abLabel = stage === 'off' ? t('ab.setA') : stage === 'a' ? t('ab.setB', { bar: barName(abStart!) }) : t('ab.off', { from: barName(state.loop.from), to: barName(state.loop.to) });
    if (loopQuick.dataset.stage !== stage) {
      loopQuick.innerHTML = iconSvg('loop');
      if (stage !== 'off') loopQuick.append(el('span', { class: 'ab-badge', 'aria-hidden': 'true' }, stage === 'a' ? 'A' : 'A-B'));
      loopQuick.dataset.stage = stage;
    }
    loopQuick.setAttribute('aria-label', abLabel);
    loopQuick.title = abLabel;
    loopQuick.classList.toggle('ab-waiting', stage === 'a');
    setIcon(metronomeButton, 'metronome', t('metronome.toggle'));
    metronomeButton.setAttribute('aria-pressed', String(!game && state.metronome.on));
    metronomeButton.disabled = !!game;
    setIcon(settingsButton, 'settings', t('settings.label'));
    settingsButton.setAttribute('aria-pressed', String(!settingsSheet.hidden));
    settingsButton.setAttribute('aria-expanded', String(!settingsSheet.hidden));
    loopQuick.setAttribute('aria-pressed', String(state.loop.on));
    loopQuick.disabled = !!game || !state.timeline;
    seek.setAttribute('aria-label', t('seek.label'));
    seek.max = String(Math.round(state.timeline?.durationMs ?? 0));
    seek.disabled = !!game || !state.timeline;
    renderPosition();
  }

  // Position before audio starts. Kept apart from the slider, whose step
  // would round a bar's start into the previous bar.
  let restMs = 0;
  function currentMs(): number {
    return state.player?.positionMs ?? restMs;
  }

  // Text and slider are written only when they change: a write per frame
  // forces the phone to lay out and repaint the bar 60 times a second.
  let shownPosition = '';
  let shownMeasure = '';
  /** Tempo heard at ms, in beats per minute, with the rehearsal speed. */
  function heardBpm(ms: number): number {
    if (!state.score || !state.timeline) return 0;
    return Math.round((tempoHeardAt(state.score, state.timeline, ms) * state.tempo) / 100);
  }

  function renderPosition(): void {
    const total = state.timeline?.durationMs ?? 0;
    const current = Math.min(currentMs(), total);
    const key = `${Math.floor(current / 1000)}|${Math.floor(total / 1000)}`;
    if (key !== shownPosition) {
      shownPosition = key;
      position.textContent = t('player.position', { current: formatTime(current), total: formatTime(total) });
      seek.setAttribute('aria-valuetext', position.textContent);
    }
    if (!state.seeking && Math.abs(Number(seek.value) - current) >= 100) seek.value = String(Math.round(current));
    if (state.timeline && state.score) {
      const instance = state.timeline.measures[measureInstanceAt(state.timeline, current)];
      const measure = instance ? state.score.measures[instance.measureIndex] : undefined;
      const key = measure ? String(measure.index) : '';
      if (key !== shownMeasure) {
        shownMeasure = key;
        measureLabel.textContent = measure ? t('measure.current', { number: measure.number || String(measure.index + 1) }) : '';
      }
      // The bpm shown in the settings follows the tempo marks as it plays.
      if (!settingsSheet.hidden) {
        const bpmText = t('tempo.valueBpm', { percent: state.tempo, bpm: heardBpm(current) });
        if (tempoValue.textContent !== bpmText) tempoValue.textContent = bpmText;
      }
    }
  }

  let notesFor: { xml: string | undefined; notes: string[] } = { xml: undefined, notes: [] };
  function renderScoreInfo(): void {
    const score = state.score;
    const lines: Array<[string, string]> = [];
    if (score?.composer) lines.push([t('scoreInfo.composer'), score.composer]);
    if (score?.rights) lines.push([t('scoreInfo.rights'), score.rights]);
    if (notesFor.xml !== state.xml) notesFor = { xml: state.xml, notes: state.xml ? scoreNotes(state.xml) : [] };
    for (const note of notesFor.notes) lines.push([t('scoreInfo.note'), note]);
    scoreInfo.hidden = lines.length === 0;
    scoreInfoTitle.textContent = t('scoreInfo.title');
    scoreInfoList.replaceChildren(...lines.map(([label, text]) => {
      const row = el('p');
      row.append(el('strong', {}, `${label}: `), document.createTextNode(text));
      return row;
    }));
  }

  function renderStatic(): void {
    shownPosition = shownMeasure = ''; // texts may be in a new language
    title.textContent = (game ? t('game.title') : state.score?.title) || (state.score || loadFailed ? '' : t('score.loading'));
    menuScoreTitle.textContent = game ? t('game.title') : state.score?.title ?? '';
    renderScoreInfo();
    menuScore.hidden = !state.score;
    byline.textContent = state.score?.composer ? t('score.byline', { composer: state.score.composer }) : '';
    notice.textContent = state.isDemo ? t('score.demoNotice') : state.fromLink ? t('share.fromLink') : '';
    notice.hidden = !state.isDemo && !state.fromLink;
    setIcon(menuButton, 'more', t('menu.button'));
    menuTitle.textContent = t('menu.label');
    exerciseLabel.textContent = t('exercise.menu');
    gamesLabel.textContent = t('game.menu');
    gameItem.textContent = t('game.title');
    graphItem.textContent = t('graph.title');
    pitchGraph.refresh();
    exercises.forEach((exercise, i) => { exerciseButtons[i]!.textContent = t(exercise.label); });
    menu.setAttribute('aria-label', t('menu.button'));
    menuItem(openItem, 'folder', t('open.button'));
    menuItem(shareButton, 'share', t('share.button'));
    shareButton.disabled = !state.xml;
    menuItem(downloadItem, 'download', t('menu.download'));
    menuItem(shareFileItem, 'download', t('shareFile.menu'));
    shareFileItem.disabled = !state.xml;
    menuItem(qrItem, 'qr', t('qr.menu'));
    qrItem.disabled = !state.xml || makingPdf;
    menuItem(pdfItem, 'pdf', t('pdf.label'));
    renderDeskTools();
    menuSongs.setAttribute('aria-label', t('library.title'));
    menuItem(libraryItem, 'library', recentSongs.querySelector('.menu-song:not(.menu-save-current)') ? t('library.more') : t('library.button'));
    libraryTitle.textContent = t('library.title');
    setIcon(libraryClose, 'close', t('settings.close'));
    libraryNote.textContent = t('library.note');
    savePromptText.textContent = t('library.savePrompt');
    saveYes.textContent = t('library.save');
    saveNo.textContent = t('library.notNow');
    progressBar.setAttribute('aria-label', t('loading.label'));
    for (const [node, render] of liveTexts) node.textContent = render();
    renderInstall();
    if (state.score) nameAddedParts(state.score);
    menuItem(aboutItem, 'info', t('about.menu'));
    aboutTitle.textContent = t('about.menu');
    setIcon(aboutClose, 'close', t('settings.close'));
    aboutTagline.textContent = t('app.tagline');
    aboutText.textContent = t('about.text');
    aboutAuthor.textContent = t('about.author', { name: 'Lucas Bellinaso' });
    aboutCode.textContent = t('about.code');
    aboutIssue.textContent = t('about.issue');
    aboutLicense.textContent = t('app.footer.license');
    aboutGpl.textContent = t('about.gpl');
    aboutNotices.textContent = t('app.footer.notices');
    aboutVersion.textContent = t('about.version', { version: __CHORUS_VERSION__ });
    pdfItem.disabled = !state.xml || makingPdf;
    downloadItem.disabled = !state.xml;
    shareNote.textContent = t('share.note');
    openHint.textContent = t('open.hint');
    voiceLabel.textContent = t('voice.label');
    settingsTitle.textContent = t('settings.label');
    setIcon(settingsClose, 'close', t('settings.close'));
    mixerTitle.textContent = t('mixer.title');
    soundNote.textContent = t('player.soundNote');
    hearOthersText.textContent = t('settings.hearOthers');
    hearOthersHint.textContent = t('settings.hearOthersHint');
    hearOthersBox.checked = state.hearOthers;
    noteNamesText.textContent = t('settings.noteNames');
    noteNamesBox.checked = state.noteNames;
    tunerText.textContent = t('settings.tuner');
    tunerBox.checked = state.tunerOn;
    tunerBox.disabled = !!game;
    tunerPanel.setVisible(state.tunerOn && !pitchGraph.isOpen());
    shareSettingsText.textContent = t('settings.shareSettings');
    shareSettingsBox.checked = includeShareSettings;
    resetPrefs.textContent = t('prefs.reset');
    renderTranspose();
    renderLayout();
    renderVoices();
    renderPractice();
    renderTransport();
    renderMixer();
    renderGame();
  }

  // ---- Playback loop ------------------------------------------------------
  let lastMeasure = -1;
  // Sounding events and the time span in which they stay the same.
  let active: { ids: string[]; fromMs: number; untilMs: number; timeline?: PlaybackTimeline } = { ids: [], fromMs: 0, untilMs: -1 };
  function renderHighlight(): void {
    const { timeline, player, view } = state;
    if (!timeline || !view) return;
    const ms = currentMs();
    // Game notes occupy one entire measure. Keep the sounding note centred
    // under the fixed mask until that measure ends; ordinary scores keep
    // continuous flow with the original playhead and follower.
    const gameNote = game?.noteAt(ms);
    gameMask.update(game, ms);
    const positionScore = () => {
      if (game) view.setFlowPosition(gameNote?.startMs ?? ms, 0, 0.5);
      else view.setFlowPosition(ms, player?.playing ? player.tempoFactor : 0);
    };
    if (!player?.playing && tappedNote && tappedNote.timeline === timeline) {
      view.highlight([tappedNote.target.eventId]);
      active = { ids: [], fromMs: 0, untilMs: -1 };
      positionScore();
      view.revealActive(sheet, bar.offsetHeight);
      return;
    }
    // At the very start with nothing playing, show the score clean. Anywhere
    // else (paused, or moved with the bar buttons) show where we are.
    if (!player?.playing && ms === 0) {
      view.highlight([]);
      active = { ids: [], fromMs: 0, untilMs: -1 };
      positionScore();
      lastMeasure = -1;
      return;
    }
    if (!(ms >= active.fromMs && ms < active.untilMs) || active.timeline !== timeline) {
      const found = activeEventsUntil(timeline, ms);
      active = { ...found, timeline, ids: found.events.map((e) => e.eventId) };
      view.highlight(active.ids);
    }
    positionScore();
    const measure = measureInstanceAt(timeline, ms);
    if (measure !== lastMeasure) {
      lastMeasure = measure;
      view.revealActive(sheet, bar.offsetHeight);
    }
  }

  let frame = 0;
  let animationError = false;
  const stats = { since: 0, frames: 0, worst: 0, last: 0, lastMs: -1, steps: 0, errPx: 0, errMs: 0, js: 0 };
  function measureFrame(): void {
    const now = performance.now();
    if (stats.last) {
      stats.frames++;
      stats.worst = Math.max(stats.worst, now - stats.last);
    } else stats.since = now;
    stats.last = now;
    const ms = currentMs();
    if (stats.lastMs >= 0 && ms <= stats.lastMs) stats.steps++; // stood still or went back
    stats.lastMs = ms;
    const error = state.view?.trackingError;
    if (error && Math.abs(error.px) > Math.abs(stats.errPx)) Object.assign(stats, { errPx: error.px, errMs: error.ms });
    if (now - stats.since >= 1000) {
      fpsBox.textContent = t('debug.fps', {
        fps: Math.round((stats.frames * 1000) / (now - stats.since)),
        worst: Math.round(stats.worst),
        steps: stats.steps,
        errPx: stats.errPx.toFixed(1),
        errMs: Math.round(stats.errMs),
        js: stats.js.toFixed(1),
      });
      const f = state.view?.followerSettings;
      if (f) fpsBox.textContent += ` · ω ${f.omega} rad/s · ζ ${f.zeta} · amax ${f.maxAccel} px/s²`;
      Object.assign(stats, { since: now, frames: 0, worst: 0, steps: 0, errPx: 0, errMs: 0, js: 0 });
    }
  }

  function tick(): void {
    const jsStart = debugFps ? performance.now() : 0;
    if (debugFps) measureFrame();
    // An error here must not stop the loop (the score would freeze while the
    // music goes on); show it once so it can be reported.
    try {
      renderPosition();
      renderHighlight();
    } catch (error) {
      if (!animationError) {
        animationError = true;
        console.error(error);
        say(status, () => `${t('error.animation')} ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (debugFps) stats.js = Math.max(stats.js, performance.now() - jsStart);
    if (state.player?.playing) frame = requestAnimationFrame(tick);
    else {
      frame = 0;
      releaseAudible(); // the music ended
      stats.last = 0;
      stats.lastMs = -1;
      renderTransport();
    }
  }

  /**
   * On a phone the score starts below the title, voice picker and buttons,
   * mostly under the transport bar. When playback starts, scroll the page so
   * the score fills the screen, then follow the notes inside it.
   */
  function bringScoreIntoView(): void {
    const box = notation.getBoundingClientRect();
    const visibleBottom = window.innerHeight - bar.offsetHeight;
    if (box.top >= 0 && box.bottom <= visibleBottom) return;
    if (typeof notation.scrollIntoView === 'function') notation.scrollIntoView({ block: 'start', behavior: 'smooth' });
    lastMeasure = -1; // reveal the sounding notes again once the page has moved
  }

  /** Start instrument preparation in the background. The loading bar has
   * its own timeout, independent of the short optional Play budget. */
  function prepareSounds(player: Player): Promise<void> {
    if (!state.timeline || !state.score) return Promise.resolve();
    const timeline = state.timeline;
    const parts = state.score.parts;
    const task = loading.start(1);
    const work = player.prepare(timeline, parts).catch(error => {
      console.warn('recorded sounds unavailable, using synthesized ones', error);
    });
    void waitAtMost(work, SOUND_TIMEOUT_MS).finally(() => task.done());
    return work;
  }

  let pendingPlayer: Promise<Player> | undefined;
  async function ensurePlayer(context?: AudioContext): Promise<Player> {
    if (state.player) return state.player;
    if (pendingPlayer) return pendingPlayer;
    pendingPlayer = initializePlayer(context);
    try { return await pendingPlayer; }
    finally { pendingPlayer = undefined; }
  }

  async function initializePlayer(context?: AudioContext): Promise<Player> {
    const player = new Player(await loading.track(() => createBackend(context)));
    // Attach the engine immediately, keeping sample preparation in flight.
    // Player.play gates transport start on the same readiness promise.
    void prepareSounds(player);
    player.load(state.timeline!, state.score!.parts);
    for (const [id, mix] of Object.entries(state.mix)) player.setMix(id, mix);
    player.setLeadVoices(leadVoices(voiceChoice()));
    player.setMetronome(state.metronome);
    player.setPitchGame(!!game);
    player.setMonitorMuted(tunerMonitorMuted);
    player.setTempo(state.tempo / 100);
    player.onEnd(() => {
      game?.finish();
      renderGame();
      renderTransport();
      renderHighlight();
    });
    state.player = player;
    applyLoop();
    const start = restMs;
    if (start > 0) player.seek(start);
    return player;
  }

  /**
   * Unlocks audio inside the tap, before anything is awaited: a new context
   * the first time, a resume after that (iOS suspends or "interrupts" it
   * when the app goes to the background or a call comes in), and sound that
   * the iPhone's silent switch won't mute.
   */
  function unlockInTap(duplex = tunerPanel.captureInUse()): void {
    keepAudible(duplex);
    audioContext ??= state.player ? undefined : unlockAudio();
    if (audioContext && audioContext.state !== 'running') void audioContext.resume().catch(() => undefined);
  }

  async function togglePlay(): Promise<void> {
    if (state.starting) return;
    if (!state.player?.playing && (state.timeline || scoreTask) && !playQueued) {
      unlockInTap(state.tunerOn || tunerPanel.captureInUse());
      if (state.tunerOn) tunerPanel.activate();
    }
    if (scoreTask) {
      // Still loading: play as soon as it is ready (a second tap cancels).
      playQueued = !playQueued;
      if (!playQueued) {
        tunerPanel.cancelPendingCapture();
        releaseAudible();
      }
      renderTransport();
      return;
    }
    if (!state.timeline) return;
    await startOrPause();
  }

  /** Plays or pauses; movingAt: see Player.play (music let go while moving). */
  let startRequest = 0;
  async function startOrPause(movingAt = 0): Promise<void> {
    if (!state.timeline || state.starting) return;
    stopFling();
    resumeAfterDrag = false;
    const request = ++startRequest;
    try {
      if (state.player?.playing) {
        state.player.pause();
        if (game?.interrupt()) renderGame();
        releaseAudible();
      } else {
        clearTappedNote();
        keepAudible(tunerPanel.captureInUse());
        const context = state.player ? undefined : audioContext;
        const timeline = state.timeline;
        state.starting = true;
        renderTransport();
        const player = await ensurePlayer(context);
        if (request !== startRequest || timeline !== state.timeline) {
          if (request === startRequest) state.starting = false;
          renderTransport();
          return;
        }
        const freshGame = game && (!game.started || game.finished);
        if (freshGame && game) {
          game.begin();
          sharedGameResult = undefined;
          saveSettings();
          player.seek(0);
          restMs = 0;
          renderGame();
        }
        await player.play(movingAt, async () => {
          await tunerPanel.waitForAudioReady();
          if (game && !tunerPanel.captureActive() && request === startRequest) {
            player.pause(); // cancel this pending start, not a zero-point round
            say(status, () => t('game.micRequired'));
          }
        });
        if (request !== startRequest) return;
        state.starting = false;
        if (!player.playing) {
          if (freshGame) { game?.reset(); renderGame(); }
          releaseAudible(); renderTransport(); return;
        }
        say(status, null);
        bringScoreIntoView();
        if (!frame) frame = requestAnimationFrame(tick);
      }
    } catch (error) {
      if (request !== startRequest) return;
      console.error(error);
      state.starting = false;
      releaseAudible();
      say(status, () => error instanceof AudioBlockedError ? t('error.audioBlocked') : t('error.audio'));
    }
    renderTransport();
  }

  function seekTo(ms: number): void {
    if (game?.started && !game.finished) return;
    // A jump (buttons, a note) during a slide stops it, and the music held
    // for the drag goes on from there.
    if (stopFling()) resumeIfPending();
    setPosition(ms);
  }

  /** Moves the playback position (slider, measure, score) without stopping a fling. */
  function setPosition(ms: number): void {
    if (tappedNote) clearTappedNote();
    restMs = ms;
    seek.value = String(Math.round(ms));
    state.player?.seek(ms);
    renderPosition();
    renderHighlight();
  }

  // ---- Events -------------------------------------------------------------
  playButton.addEventListener('click', () => void togglePlay());
  function stopPlayback(): void {
    ++startRequest;
    if (state.starting || playQueued) tunerPanel.cancelPendingCapture();
    state.starting = false;
    playQueued = false;
    clearTappedNote();
    state.player?.stop();
    game?.reset();
    renderGame();
    releaseAudible();
    restMs = state.player ? state.player.positionMs : 0;
    seek.value = String(Math.round(restMs));
    renderTransport();
    renderHighlight();
  }
  stopButton.addEventListener('click', stopPlayback);
  const step = (direction: -1 | 1) => {
    if (state.timeline) seekTo(stepMeasure(state.timeline, currentMs(), direction));
  };
  prevButton.addEventListener('click', () => step(-1));
  nextButton.addEventListener('click', () => step(1));
  seek.addEventListener('pointerdown', () => {
    if (stopFling()) resumeIfPending();
    state.seeking = true;
  });
  seek.addEventListener('input', () => {
    state.seeking = true;
    seekTo(Number(seek.value));
  });
  seek.addEventListener('change', () => {
    state.seeking = false;
    seekTo(Number(seek.value));
  });
  // PDF of the score as drawn on screen (just the voice in Só a minha voz), on A4 pages.
  pdfButton.addEventListener('click', async () => {
    if (!state.xml || !state.score || makingPdf) return;
    makingPdf = true;
    renderVoices();
    say(status, () => t('pdf.making'));
    try {
      const { buildScorePdf, pdfFileName } = await import('../notation/pdf-export');
      const partIds = shownParts() ?? undefined;
      const clean = withoutScoreNotes(state.xml);
      const blob = await buildScorePdf({ xml: state.noteNames ? withNoteNames(clean, state.score, getLocale()) : clean, score: state.score, partIds });
      const url = URL.createObjectURL(blob);
      const link = el('a', { href: url, download: pdfFileName(state.score, partIds) });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      say(status, null);
    } catch (error) {
      console.error(error);
      say(status, () => t('pdf.error'));
    }
    makingPdf = false;
    renderVoices();
  });

  resetPrefs.addEventListener('click', () => {
    clearPreferences();
    prefs = {};
    setMetronome({ ...DEFAULT_METRONOME });
    clearPreferences(); // setMetronome stored the default again
    if (!state.instrumentsOn) setInstruments(true);
    if (state.hearOthers) setHearOthers(false);
    state.noteNamesOverride = undefined;
    state.tunerRequested = undefined;
    setTuner(false);
    includeShareSettings = false;
    shareSettingsBox.checked = false;
    if (state.noteNames) setNoteNames(false);
    saveSettings();
    renderTransport();
    resetPrefsNote.textContent = t('prefs.resetDone');
  });
  function setTuner(on: boolean): void {
    on = !!game || on;
    state.tunerOn = on;
    tunerBox.checked = on;
    tunerPanel.setVisible(on);
    // Rebuild the track immediately for the new width, including when paused.
    fitSheet();
    state.view?.render();
    lastMeasure = -1;
    renderHighlight();
  }
  tunerBox.addEventListener('change', () => {
    prefs = savePreferences({ tuner: tunerBox.checked });
    state.tunerRequested = tunerBox.checked;
    const player = state.player;
    const resume = !!player?.playing;
    if (resume && player) {
      const position = player.positionMs;
      player.pause();
      player.seek(position);
    }
    setTuner(tunerBox.checked);
    if (tunerBox.checked) tunerPanel.activate();
    if (resume) { unlockInTap(); void startOrPause(); }
    saveSettings();
  });
  function setNoteNames(on: boolean): void {
    state.noteNames = on;
    noteNamesBox.checked = on;
    if (state.xml && state.score && state.view) {
      void showNotation(state.xml, state.score).then(renderHighlight);
    }
  }
  noteNamesBox.addEventListener('change', () => {
    prefs = savePreferences({ noteNames: noteNamesBox.checked });
    state.noteNamesOverride = noteNamesBox.checked;
    setNoteNames(noteNamesBox.checked);
    saveSettings();
  });
  function setHearOthers(on: boolean): void {
    state.hearOthers = on;
    hearOthersBox.checked = on;
    applyVoiceMix();
    renderMixer();
  }
  hearOthersBox.addEventListener('change', () => {
    setHearOthers(hearOthersBox.checked);
    prefs = savePreferences({ hearOthers: state.hearOthers });
  });
  instrumentsButton.addEventListener('click', () => {
    setInstruments(!state.instrumentsOn);
    prefs = savePreferences({ instrumentsOn: state.instrumentsOn });
  });

  highlightButton.addEventListener('click', () => selectMode('highlight'));
  onlyMineButton.addEventListener('click', () => selectMode('only'));

  // ⋮ menu: opens below its button; closes on choice, outside tap or Escape.
  function openMenu(): void {
    void renderMenuSongs();
    menu.hidden = false;
    menuButton.setAttribute('aria-expanded', 'true');
    menu.querySelector<HTMLElement>('[role^="menuitem"]:not([disabled])')?.focus();
  }
  function closeMenu(): void {
    if (menu.hidden) return;
    menu.hidden = true;
    menuButton.setAttribute('aria-expanded', 'false');
  }
  menuButton.addEventListener('click', () => (menu.hidden ? openMenu() : closeMenu()));
  document.addEventListener('pointerdown', (event) => {
    if (!menu.hidden && !menu.contains(event.target as Node) && !menuButton.contains(event.target as Node)) closeMenu();
  });
  menu.addEventListener('keydown', (event) => {
    const items = [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])')];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'Escape') {
      closeMenu();
      menuButton.focus();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      items[(i + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
    }
  });
  transposeDown.addEventListener('click', () => void setTranspose(state.transpose - 1));
  transposeUp.addEventListener('click', () => void setTranspose(state.transpose + 1));
  transposeReset.addEventListener('click', () => void setTranspose(0));
  openItem.addEventListener('click', () => {
    closeMenu();
    fileInput.click();
  });
  pdfItem.addEventListener('click', () => {
    closeMenu();
    pdfButton.click();
  });
  /** Saves a file through the browser's download. */
  function saveFile(blob: Blob, name: string): void {
    const url = URL.createObjectURL(blob);
    const link = el('a', { href: url, download: name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  downloadItem.addEventListener('click', () => {
    closeMenu();
    if (!state.xml) return;
    saveFile(new Blob([state.xml], { type: 'application/vnd.recordare.musicxml+xml' }), `${(state.score?.title || 'chorus').replace(/[\\/:*?"<>|]+/g, '_')}.musicxml`);
  });

  /** The share page for the whole score (or some parts), saved as a file. */
  async function saveShareFile(partIds?: string[]): Promise<void> {
    if (!state.xml || !state.score) return;
    const parts = partIds ?? state.score.parts.map((p) => p.id);
    const label = partIds ? joinNames(partIds.map(partLabel)) : '';
    const link = await linkFor(partIds, label);
    const html = buildShareFile({
      link,
      title: [state.score.title, label].filter(Boolean).join(' — '),
      composer: state.score.composer ?? '',
      parts: parts.map(partLabel),
      lang: document.documentElement.lang || 'pt',
      text: { open: t('shareFile.open'), intro: t('shareFile.intro'), hint: t('shareFile.hint') },
    });
    saveFile(new Blob([html], { type: 'text/html' }), shareFileName(state.score.title));
    say(status, () => `${t('shareFile.saved')} ${t('shareFile.howTo')}`);
  }
  shareFileItem.addEventListener('click', () => {
    closeMenu();
    void saveShareFile();
  });

  // Sheet of QR codes of the link (as "Enviar link" sends it), an A4 page
  // per code; a piece too long for one readable code gets one per group of
  // parts, which the singer's phone joins like split links.
  qrItem.addEventListener('click', async () => {
    closeMenu();
    if (!state.xml || !state.score || makingPdf) return;
    makingPdf = true;
    renderVoices();
    say(status, () => t('qr.making'));
    try {
      const { buildQrSheet, fitsOneCode, qrFileName } = await import('../share/qr-sheet');
      const whole = await linkFor();
      let pages = [{ heading: '', link: whole }];
      if (!fitsOneCode(whole)) {
        const groups = (await partGroups((_, link) => fitsOneCode(link))) ?? [];
        pages = [];
        for (const [i, ids] of groups.entries()) {
          const heading = t('split.part', { n: i + 1, count: groups.length });
          const label = `${heading}: ${joinNames(ids.map(partLabel))}`;
          pages.push({ heading: label, link: await linkFor(ids, label, heading) });
        }
      }
      const blob = buildQrSheet({ title: state.score.title, composer: state.score.composer ?? '', pages, caption: t('qr.caption'), joinHint: t('qr.join', { count: pages.length }), site: `${location.host}${location.pathname}`.replace(/\/(index\.html)?$/, '') });
      const url = URL.createObjectURL(blob);
      const link = el('a', { href: url, download: qrFileName(state.score.title, 'QR code') });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      say(status, null);
    } catch (error) {
      console.error(error);
      say(status, () => t('qr.error'));
    }
    makingPdf = false;
    renderVoices();
  });

  // Rehearsal settings sheet.
  function toggleSettings(open = settingsSheet.hidden): void {
    settingsSheet.hidden = !open;
    renderTransport();
    if (open) settingsClose.focus();
  }
  settingsButton.addEventListener('click', () => toggleSettings());
  metronomeButton.addEventListener('click', () => {
    setMetronome({ on: !state.metronome.on });
    renderTransport();
  });
  settingsClose.addEventListener('click', () => {
    toggleSettings(false);
    settingsButton.focus();
  });
  tempoInput.addEventListener('input', () => setTempo(Number(tempoInput.value)));
  tempoReset.addEventListener('click', () => setTempo(100));
  loopFrom.addEventListener('change', () => {
    const from = Number(loopFrom.value);
    setLoop({ from, to: Math.max(from, state.loop.to) });
  });
  loopTo.addEventListener('change', () => setLoop({ to: Number(loopTo.value) }));
  loopToggle.addEventListener('click', () => {
    abStart = null;
    setLoop({ on: !state.loop.on });
  });
  // A-B: start, end and repeat, off.
  loopQuick.addEventListener('click', () => {
    if (!state.timeline) return;
    const instance = state.timeline.measures[measureInstanceAt(state.timeline, currentMs())];
    const current = instance?.measureIndex ?? 0;
    const stage: AbStage = state.loop.on ? 'on' : abStart !== null ? 'a' : 'off';
    const next = nextAb({ stage, from: abStart ?? state.loop.from, to: state.loop.to }, current);
    if (next.stage === 'a') {
      abStart = next.from;
      state.view?.markMeasures({ from: next.from, to: next.from });
      renderTransport();
    } else if (next.stage === 'on') {
      abStart = null;
      setLoop({ from: next.from, to: next.to, on: true });
    } else {
      setLoop({ on: false });
    }
  });

  // A finger (or the mouse) drags the score sideways under the fixed green
  // bar, and the position moves with it, like the slider below. Thrown fast,
  // the stopped score keeps sliding and slows down (inertia with damping),
  // stopping wherever the friction ends. While the music plays, the drag
  // takes hold of it like a DJ's record: going forward plays the notes passed
  // (short, softer when fast), going back is silent; let go, the music eases
  // back to its normal speed from the release speed and plays on (thrown
  // back, it slides back silently and plays on from where it stops). The scrolling follower starts from that point, with no jump.
  let drag: { id: number; x: number; y: number; moved: boolean; samples: Array<{ t: number; x: number }>; times: Array<{ t: number; x: number }> } | null = null;
  let justDragged = false;
  let tapPointerType = '';
  let fling: number | null = null; // animation frame of a sliding score
  let resumeAfterDrag = false; // the music is held by the finger and plays on after it
  let scrubAt = 0; // real time of the last scrub step (ms)

  function resumeIfPending(movingAt = 0): void {
    if (!resumeAfterDrag) return;
    resumeAfterDrag = false;
    if (!state.player?.playing) void startOrPause(movingAt);
  }

  function stopFling(): boolean {
    if (fling === null) return false;
    cancelAnimationFrame(fling);
    fling = null;
    return true;
  }

  /** Moves the held music to ms, playing the notes passed going forward. */
  function scrubTo(ms: number, now = performance.now()): void {
    const from = currentMs();
    setPosition(ms);
    const to = currentMs();
    const dt = Math.max(1, now - scrubAt);
    scrubAt = now;
    const normal = state.player?.tempoFactor ?? 1;
    state.player?.scrub(from, to, (to - from) / dt / normal);
  }

  function startFling(speed: number): void {
    const view = state.view;
    if (!view || !state.timeline || state.player?.playing) return;
    const fromMs = currentMs();
    // Where the friction would stop it, held at the start and end of the piece.
    const target = view.timeAfterDrag(fromMs, flingDistance(speed));
    const total = view.dragBetween(fromMs, target);
    const begin = performance.now();
    const step = (now: number) => {
      const t = (now - begin) / 1000;
      const done = flingDone(total, t);
      fling = done ? null : requestAnimationFrame(step);
      setPosition(done ? target : view.timeAfterDrag(fromMs, flingTravel(total, t)));
      if (done) resumeIfPending();
    };
    fling = requestAnimationFrame(step);
  }

  /** The held music let go at release (ms of score per second): eases back to normal, then plays. */
  function startSpinUp(release: number): void {
    const duration = state.timeline?.durationMs ?? 0;
    const normal = 1000 * (state.player?.tempoFactor ?? 1);
    const fromMs = currentMs();
    const begin = performance.now();
    scrubAt = begin;
    const step = (now: number) => {
      const t = (now - begin) / 1000;
      const ms = Math.min(duration, Math.max(0, spinUpAt(fromMs, release, normal, t)));
      scrubTo(ms, now);
      if (ms >= duration) {
        // Ran off the end: the piece is over, nothing to play on.
        fling = null;
        resumeAfterDrag = false;
        renderTransport();
        return;
      }
      if (spinUpDone(release, normal, t)) {
        fling = null;
        resumeIfPending(normal);
        return;
      }
      fling = requestAnimationFrame(step);
    };
    fling = requestAnimationFrame(step);
  }

  sheet.addEventListener('pointerdown', (event) => {
    if (event.isPrimary) tapPointerType = event.pointerType;
    if (game) return; // no scrubbing during a scored round
    // A touch on a sliding score stops it there (and holds the music, if it
    // was easing back), and is not a tap on a note.
    if (stopFling()) {
      justDragged = true;
      window.setTimeout(() => (justDragged = false), 400);
    }
    if (!event.isPrimary || !state.view?.canDrag) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false, samples: [{ t: event.timeStamp, x: event.clientX }], times: [{ t: event.timeStamp, x: currentMs() }] };
  });
  sheet.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x;
    if (!drag.moved) {
      // A sideways move, not a tap or a vertical scroll.
      if (Math.abs(dx) < DRAG_START_PX || Math.abs(dx) < Math.abs(event.clientY - drag.y)) return;
      drag.moved = true;
      sheet.setPointerCapture?.(event.pointerId);
      if (state.player?.playing) {
        // The finger takes hold of the music. The sound that keeps the phone
        // audible stays on, so it can play on after without a tap.
        state.player.pause();
        resumeAfterDrag = true;
        scrubAt = performance.now();
        renderTransport();
      }
    }
    drag.x = event.clientX;
    const target = state.view ? state.view.timeAfterDrag(currentMs(), dx) : currentMs();
    if (resumeAfterDrag) scrubTo(target);
    else seekTo(target);
    drag.samples.push({ t: event.timeStamp, x: event.clientX });
    drag.times.push({ t: event.timeStamp, x: currentMs() });
    if (drag.samples.length > 20) drag.samples.shift();
    if (drag.times.length > 20) drag.times.shift();
    event.preventDefault();
  });
  const endDrag = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.id) return;
    const released = event.type === 'pointerup';
    // The click that follows the release must not jump to a note.
    if (drag.moved) {
      justDragged = true;
      window.setTimeout(() => (justDragged = false), 0);
    }
    if (resumeAfterDrag) {
      // Let go of the held music, at its speed at release (ms of score per s).
      const speed = drag.moved && released ? releaseSpeed(drag.times, event.timeStamp) : 0;
      if (speed >= 0) startSpinUp(speed);
      else {
        // Thrown back: it slides back silently, then plays on from there.
        const px = releaseSpeed(drag.samples, event.timeStamp);
        if (Math.abs(px) >= FLING_MIN_SPEED) startFling(px);
        else resumeIfPending();
      }
    } else if (drag.moved) {
      const speed = released ? releaseSpeed(drag.samples, event.timeStamp) : 0;
      if (Math.abs(speed) >= FLING_MIN_SPEED) startFling(speed);
    }
    drag = null;
  };
  sheet.addEventListener('pointerup', endDrag);
  sheet.addEventListener('pointercancel', (event) => {
    if (event.isPrimary) tapPointerType = '';
    endDrag(event);
  });

  sheet.addEventListener('click', (event) => {
    const pointerType = tapPointerType;
    tapPointerType = '';
    if (justDragged || (game?.started && !game.finished)) return;
    const id = state.view?.eventAtTap(event, pointerType);
    if (!id || !state.timeline) return;
    const tap = planScoreTap(state.timeline, id, {
      playing: state.player?.playing ?? false,
      busy: state.starting || resumeAfterDrag || !!scoreTask,
      tunerOn: state.tunerOn,
    });
    if (!tap) return;
    seekTo(tap.ms);
    if (!tap.reference) return;
    tappedNote = { target: tap.reference, timeline: state.timeline };
    renderHighlight();
    unlockInTap(tap.activateTuner || tunerPanel.captureInUse());
    if (tap.activateTuner) tunerPanel.activate();
    referenceTone.play(tap.reference, async () => {
      const player = await ensurePlayer(audioContext);
      await tunerPanel.waitForAudioReady();
      return player;
    });
    tunerPanel.refresh();
  });

  document.addEventListener('keydown', (event) => {
    if (pitchGraph.isOpen() || event.code !== 'Space' || event.repeat) return;
    const target = event.target as HTMLElement | null;
    if (target && /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(target.tagName)) return;
    event.preventDefault();
    void togglePlay();
  });

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    beginScore();
    try {
      await openFileBytes(new Uint8Array(await file.arrayBuffer()), file.name);
    } finally {
      endScore();
    }
  });

  /**
   * Opens a score file: from "Abrir partitura", from Android's "Compartilhar
   * > Chorus" (kept by the service worker) or from the computer's "Abrir com".
   */
  async function openFileBytes(bytes: Uint8Array, name: string): Promise<void> {
    const file = { name };
    // A Chorus share page: open the score its link carries.
    if (isShareFile(bytes, file.name)) {
      const payload = scoreFromShareFile(new TextDecoder().decode(bytes));
      if (payload) await loadFragment(`#${payload}`);
      else say(status, () => `${t('error.title')} ${t('shareFile.notChorus')}`);
      return;
    }
    let isMscz = false;
    try {
      isMscz = detectFormat(bytes, file.name) === 'mscz';
    } catch {
      /* openScore reports the error below */
    }
    if (isMscz) say(status, () => t('open.msczConverting'));
    // A file someone sent, like a link: offer to keep it in Minhas músicas.
    await loadBytes(bytes, file.name, { isDemo: false, fromLink: shared });
  }
  let shared = false;

  /** A file shared to Chorus on Android waits in the service worker's cache. */
  async function openSharedFile(): Promise<void> {
    const params = new URLSearchParams(location.search);
    params.delete('shared');
    const search = params.toString();
    history.replaceState(null, '', `${location.pathname}${search ? `?${search}` : ''}${location.hash}`);
    try {
      const cache = await caches.open('chorus-share');
      const response = await cache.match('shared-file');
      if (!response) {
        await openStart();
        say(status, () => `${t('error.title')} ${t('shareTarget.nothing')}`);
        return;
      }
      await cache.delete('shared-file');
      const name = decodeURIComponent(response.headers.get('x-file-name') ?? 'partitura');
      shared = true;
      await openFileBytes(new Uint8Array(await response.arrayBuffer()), name);
    } catch {
      say(status, () => `${t('error.title')} ${t('shareTarget.nothing')}`);
    } finally {
      shared = false;
    }
  }
  // Chrome on a computer: "Abrir com > Chorus" on a score file.
  const launch = (window as unknown as { launchQueue?: { setConsumer(fn: (params: { files: Array<{ getFile(): Promise<File> }> }) => void): void } }).launchQueue;
  launch?.setConsumer(async (params) => {
    const handle = params.files[0];
    if (!handle) return;
    const file = await handle.getFile();
    externalOpen = true;
    shared = true;
    try {
      await openFileBytes(new Uint8Array(await file.arrayBuffer()), file.name);
    } finally {
      shared = false;
    }
  });

  /** Link for the score, or for some of its parts; the title slug names them. */
  async function linkFor(partIds?: string[], partsLabel = '', slugLabel = partsLabel): Promise<string> {
    if (game) return `${location.origin}${location.pathname}${serializeSettings({ score: PITCH_GAME_PATH, tuner: true, noteNames: state.noteNames })}`;
    const measures = state.score?.measures ?? [];
    // Explicit opt-in: legacy sharing stays short. Voice IDs are not copied
    // because compact/split links can remap part IDs.
    const settings: RehearsalSettings = {
      tempo: state.tempo,
      noteNames: state.noteNames,
      tuner: state.tunerOn,
      ...(state.loop.on ? { loop: { from: measures[state.loop.from]?.number ?? '', to: measures[state.loop.to]?.number ?? '' } } : {}),
    };
    const base = `${location.origin}${location.pathname}${includeShareSettings ? serializeSettings(settings) : ''}`;
    const xml = partIds ? keepParts(state.xml ?? '', partIds) : (state.xml ?? '');
    const title = [state.score?.title ?? '', slugLabel].filter(Boolean).join(' ');
    return buildScoreLink(base, await encodeScore(xml, pieceFor(partIds)), title);
  }

  /**
   * For a link with some of the parts, or from a score that came that way:
   * the piece and the places of the parts in it, so links can be joined.
   */
  function pieceFor(partIds?: string[]): PieceInfo | undefined {
    const parts = fileParts();
    const ids = partIds ?? parts.map((p) => p.id);
    const here = ids.map((id) => parts.findIndex((p) => p.id === id)).filter((i) => i >= 0);
    if (state.piece) return { ...state.piece, parts: here.map((i) => state.piece!.parts[i] ?? i) };
    if (!partIds || here.length === parts.length) return undefined;
    return { id: pieceIdFor(state.xml ?? ''), total: parts.length, parts: here };
  }

  /** Names the parts Chorus adds in the app's language. */
  function nameAddedParts(score: Score): void {
    for (const part of score.parts) if (part.generated === 'chords') part.name = t('chords.part');
  }

  /** The parts written in the file, without the ones Chorus adds (Cifras). */
  function fileParts(): Part[] {
    return (state.score?.parts ?? []).filter((p) => !p.generated);
  }

  /** A part's name as the singers see it ("Contralto" for Alto). */
  function partLabel(id: string): string {
    const part = state.score?.parts.find((p) => p.id === id);
    if (!part) return id;
    return part.kind === 'instrument' ? part.name : displayPartName(part.name, (kind) => t(`voiceName.${kind}`));
  }

  /** "Soprano e Contralto", "Soprano, Contralto e Piano". */
  function joinNames(names: string[]): string {
    try {
      return new Intl.ListFormat(document.documentElement.lang || undefined, { style: 'long', type: 'conjunction' }).format(names);
    } catch {
      return names.join(', ');
    }
  }

  async function share(): Promise<void> {
    if (!state.xml) return;
    sharePanel.hidden = false;
    shareField.hidden = true;
    const link = await linkFor();
    // Too long for WhatsApp on Android: choose the parts of each link.
    if (linkEnd(messageFor(link), link) > MAX_LINK_END) {
      sharePanel.hidden = true;
      openSplit();
      return;
    }
    await deliver(link);
  }

  /** Opens the chooser of parts for a score too long for one link. */
  function openSplit(): void {
    const parts = fileParts();
    splitTitle.textContent = t('split.title');
    splitText.textContent = t('split.working');
    setIcon(splitClose, 'close', t('settings.close'));
    splitSend.textContent = t('split.send');
    splitFile.textContent = t('shareFile.split');
    splitChoose.textContent = t('split.choose');
    splitChoose.setAttribute('aria-expanded', 'false');
    splitManual.hidden = true;
    splitAuto.replaceChildren();
    say(splitStatus, null);
    void showAutoSplit();
    // Start from the chosen voices, or every voice; instruments unticked.
    const voices = parts.filter((p) => p.kind !== 'instrument').map((p) => p.id);
    const start = new Set(state.voices.length ? state.voices : voices);
    splitList.replaceChildren(
      ...parts.map((part) => {
        const label = el('label', { class: 'check split-part' });
        const box = el('input', { type: 'checkbox', value: part.id });
        box.checked = start.has(part.id);
        box.addEventListener('change', () => void measureSplit());
        label.append(box, el('span', {}, partLabel(part.id)));
        return label;
      }),
    );
    splitSheet.hidden = false;
    settingsSheet.hidden = true;
    librarySheet.hidden = true;
    renderTransport();
    splitClose.focus();
    void measureSplit();
  }

  let splitLink = '';
  let splitLabel = '';
  let splitRun = 0;
  /** Builds the link for the ticked parts and shows whether it fits. */
  async function measureSplit(): Promise<void> {
    const run = ++splitRun;
    const ids = [...splitList.querySelectorAll<HTMLInputElement>('input:checked')].map((box) => box.value);
    splitSend.disabled = true;
    if (ids.length === 0) {
      say(splitSize, () => t('split.none'));
      splitSize.className = 'split-size';
      return;
    }
    const label = joinNames(ids.map(partLabel));
    const link = await linkFor(ids, label);
    if (run !== splitRun) return; // a newer tick is being measured
    const size = linkEnd(messageFor(link, label), link);
    const fits = size <= MAX_LINK_END;
    const number = new Intl.NumberFormat(document.documentElement.lang || undefined);
    say(splitSize, () => t(fits ? 'split.fits' : 'split.tooLong', { used: number.format(size), max: number.format(MAX_LINK_END) }));
    splitSize.className = `split-size ${fits ? 'fits' : 'too-long'}`;
    splitSend.disabled = !fits;
    splitLink = fits ? link : '';
    splitLabel = label;
  }
  splitSend.addEventListener('click', () => {
    if (!splitLink) return;
    void deliver(splitLink, splitLabel);
  });
  splitChoose.addEventListener('click', () => {
    splitManual.hidden = !splitManual.hidden;
    splitChoose.setAttribute('aria-expanded', String(!splitManual.hidden));
    if (!splitManual.hidden) splitText.textContent = t('split.text');
  });

  /**
   * Splits the parts into as few links as fit: the voices first, together
   * while they fit, then the instruments, each group in the score's order.
   * A link of a group names the piece, so the singer's phone joins them.
   */
  /**
   * The parts in as few groups as fit (fits says whether a group's link
   * does): the voices first, together while they fit, then the instruments,
   * each group in the score's order. Null when stale() turns true meanwhile.
   */
  async function partGroups(fits: (ids: string[], link: string) => boolean, stale = () => false): Promise<string[][] | null> {
    const parts = fileParts();
    const order = [...parts.filter((p) => p.kind !== 'instrument'), ...parts.filter((p) => p.kind === 'instrument')];
    const inScoreOrder = (ids: string[]) => parts.map((p) => p.id).filter((id) => ids.includes(id));
    const heading = t('split.part', { n: 9, count: 9 });
    const groups: string[][] = [];
    let current: string[] = [];
    for (const part of order) {
      const trial = inScoreOrder([...current, part.id]);
      if (current.length && !fits(trial, await linkFor(trial, `${heading}: ${joinNames(trial.map(partLabel))}`, heading))) {
        groups.push(current);
        current = [part.id];
      } else current = trial;
      if (stale()) return null;
    }
    if (current.length) groups.push(current);
    return groups.map(inScoreOrder);
  }

  let autoRun = 0;
  async function showAutoSplit(): Promise<void> {
    const run = ++autoRun;
    const parts = fileParts();
    const inScoreOrder = (ids: string[]) => parts.map((p) => p.id).filter((id) => ids.includes(id));
    const groups = await partGroups((ids, link) => linkEnd(messageFor(link, `${t('split.part', { n: 9, count: 9 })}: ${joinNames(ids.map(partLabel))}`), link) <= MAX_LINK_END, () => run !== autoRun);
    if (!groups) return;
    const count = groups.length;
    splitText.textContent = t('split.autoText', { count });
    const rows = [];
    for (const [i, group] of groups.entries()) {
      const ids = inScoreOrder(group);
      const names = joinNames(ids.map(partLabel));
      const heading = t('split.part', { n: i + 1, count });
      const label = `${heading}: ${names}`;
      const link = await linkFor(ids, label, heading);
      if (run !== autoRun) return;
      const ok = linkEnd(messageFor(link, label), link) <= MAX_LINK_END;
      const row = el('div', { class: 'split-group' });
      const text = el('p', { class: 'split-group-text' });
      text.append(el('strong', {}, heading), document.createTextNode(` ${names}`));
      const send = el('button', { type: 'button', class: 'button primary split-group-send' }, t('split.sendPart'));
      const copy = el('button', { type: 'button', class: 'button split-group-copy' }, t('split.copy'));
      const done = () => {
        row.classList.add('sent');
        text.firstChild!.textContent = `✓ ${heading}`;
      };
      send.addEventListener('click', () => void deliver(link, label).then(done));
      copy.addEventListener('click', () => {
        void navigator.clipboard.writeText(messageFor(link, label)).then(() => {
          say(splitStatus, () => t('share.copied'));
          done();
        }, () => (say(splitStatus, () => t('share.manual'))));
      });
      send.disabled = copy.disabled = !ok;
      const buttons = el('div', { class: 'split-group-buttons' });
      buttons.append(copy, send);
      row.append(text, ...(ok ? [buttons] : [el('p', { class: 'split-size too-long' }, t('split.partTooLong'))]));
      rows.push(row);
    }
    splitAuto.replaceChildren(...rows);
  }
  splitFile.addEventListener('click', () => void saveShareFile());
  splitClose.addEventListener('click', () => {
    splitSheet.hidden = true;
  });

  /** The text that goes to the messaging app: title, composer and link. */
  function messageFor(link: string, partsLabel = ''): string {
    return buildShareMessage(game ? t('game.title') : state.score?.title ?? '', state.score?.composer ?? '', link, t('share.lead'), partsLabel, t('share.readMore'));
  }

  /** Sends a link with its message: share sheet, else clipboard, else shown. */
  async function deliver(link: string, partsLabel = ''): Promise<void> {
    const message = messageFor(link, partsLabel);
    const report = (key: 'share.shared' | 'share.copied') => {
      if (!splitSheet.hidden) say(splitManual.hidden ? splitStatus : splitSize, () => t(key));
      else {
        sharePanel.hidden = false;
        say(shareMessage, () => t(key));
      }
    };
    const nav = navigator as Navigator & { share?: (data: ShareData) => Promise<void> };
    if (nav.share) {
      try {
        // The link goes inside the text so apps keep the piece's name above it.
        await nav.share({ title: state.score?.title || 'Chorus', text: message });
        report('share.shared');
        return;
      } catch (error) {
        if ((error as DOMException)?.name === 'AbortError') {
          if (splitSheet.hidden) say(shareMessage, null);
          return;
        }
      }
    }
    try {
      await navigator.clipboard.writeText(message);
      report('share.copied');
    } catch {
      sharePanel.hidden = false;
      say(shareMessage, () => t('share.manual'));
      shareField.hidden = false;
      shareField.value = link;
      shareField.select();
    }
  }
  shareButton.addEventListener('click', () => {
    closeMenu();
    void share();
  });

  // ---- Loading ------------------------------------------------------------
  /** Starts (or joins) the score's share of the loading bar. */
  function beginScore(): LoadingTask {
    if (!scoreTask) {
      ++startRequest;
      state.starting = false;
      state.player?.stop();
      clearTappedNote();
      tunerPanel.stopCapture();
      scoreTask = loading.start(3);
      renderTransport();
    }
    return scoreTask;
  }

  /** The score is ready or failed: a play tapped meanwhile starts now. */
  function endScore(): void {
    if (!scoreTask) return;
    scoreTask.done();
    scoreTask = undefined;
    const queued = playQueued;
    playQueued = false;
    renderTransport();
    if (queued && state.timeline && !state.player?.playing) {
      if (game) tunerPanel.activate();
      void startOrPause();
    }
    else if (queued) releaseAudible();
  }

  /**
   * Downloads the sounds the score needs right after it opens, so the first
   * tap on play does not wait for them. Shown on the bar; failures only
   * leave the synthesized sound.
   */
  function prefetchSounds(): void {
    const timeline = state.timeline;
    const score = state.score;
    if (!timeline || !score || timeline.notes.length === 0) return;
    let low = 127;
    let high = 0;
    for (const note of timeline.notes) {
      low = Math.min(low, note.midi);
      high = Math.max(high, note.midi);
    }
    const files = sampleFilesFor(score.parts, low, high).map((f) => f.file);
    // Download/import while notation is being laid out, not on the first Play.
    if (!options.backend) {
      void retryImport(() => import('../audio/tone-backend')).then(module => module.preloadTone()).catch(() => undefined);
    }
    void loading.track((task) => waitAtMost(prefetchSamples(files,
      (done, total) => task.progress(total ? done / total : 1), undefined, offlineSampleDecoder()), SOUND_TIMEOUT_MS), 2);
  }

  async function loadBytes(bytes: Uint8Array, name: string, info: { isDemo: boolean; scorePath?: string; fromLink?: boolean; song?: SavedSong; piece?: PieceInfo }): Promise<void> {
    const task = beginScore();
    try {
      const { score, xml } = await openScore(bytes, name);
      task.progress(0.35);
      state.player?.stop();
      seek.value = '0';
      restMs = 0;
      nameAddedParts(score);
      state.score = score;
      loadFailed = false;
      showLinkHelp(false);
      state.timeline = buildTimeline(score);
      state.isDemo = info.isDemo;
      state.scorePath = info.scorePath;
      game = info.scorePath === PITCH_GAME_PATH ? new PitchGame(state.timeline.notes) : undefined;
      if (!game || sharedGameResult?.total !== game.total) sharedGameResult = undefined;
      state.player?.setPitchGame(!!game);
      state.fromLink = info.fromLink ?? false;
      state.songId = undefined;
      state.piece = info.piece ?? info.song?.piece;
      state.xml = xml;
      state.originalXml = xml;
      state.transpose = 0;
      sharePanel.hidden = true;
      state.mix = {};
      state.voices = [];
      state.noteNamesOverride = pending?.noteNames;
      state.tunerRequested = pending?.tuner;
      state.tunerOn = !!game || (pending?.tuner ?? (prefs.tuner === true));
      tunerPanel.setVisible(state.tunerOn && !pitchGraph.isOpen());
      state.noteNames = pending?.noteNames ?? (prefs.noteNames === true);
      state.mode = 'none';
      state.instrumentsOn = prefs.instrumentsOn ?? true;
      state.instrumentSettings = {};
      state.loop = { from: 0, to: Math.max(0, score.measures.length - 1), on: false };
      abStart = null;
      applyPending(score);
      if (game) {
        state.tempo = 100;
        state.loop.on = false;
        state.tunerRequested = undefined; // the game path itself enables the tuner
      }
      if (state.player) void prepareSounds(state.player);
      else prefetchSounds();
      state.player?.load(state.timeline, score.parts);
      state.player?.setTempo(state.tempo / 100);
      // Every part at its level for the mode (instruments softer than the
      // voices, or muted if the singer turned them off).
      applyVoiceMix();
      for (const part of score.parts) state.player?.setMix(part.id, getMix(part.id));
      state.player?.setLeadVoices(leadVoices(voiceChoice()));
      applyLoop();
      say(status, null);
      renderStatic();
      task.progress(0.5);
      await showNotation(xml, score, task);
      renderHighlight();
      saveSettings();
      if (game) { savePrompt.hidden = true; }
      else if (!info.isDemo) await rememberSong(score, xml, info.song);
      else {
        savePrompt.hidden = true;
        scheduleInstallOffer();
      }
      if (!game) applyPreferredVoice(score);
    } catch (error) {
      console.error(error);
      if (!state.score) loadFailed = true;
      say(status, () => `${t('error.title')} ${t(errorMessageKey(error))}`);
      renderStatic();
    } finally {
      endScore();
    }
  }

  /**
   * With no voice from the link or the song's saved choices, chooses the
   * singer's usual voice (a tenor gets Tenor) and what it does.
   */
  function applyPreferredVoice(score: Score): void {
    if (state.voices.length > 0) return;
    const id = matchVoice(score.parts.filter((p) => p.kind !== 'instrument'), prefs.voice);
    if (!id) return;
    state.voices = [id];
    state.mode = prefs.mode ?? 'highlight';
    applyVoiceChoice();
    saveSettings();
  }

  /** Applies voice and loop from the address once, to the first score that loads. */
  function applyPending(score: Score): void {
    const settings = pending;
    pending = undefined;
    if (!settings) return;
    if (settings.tempo !== undefined) state.tempo = settings.tempo;
    const singing = score.parts.filter((p) => p.kind !== 'instrument');
    const known = (settings.voices ?? []).filter((id) => singing.some((p) => p.id === id));
    if (known.length > 0 && known.length < singing.length) {
      state.voices = singing.map((p) => p.id).filter((id) => known.includes(id));
      state.mode = 'highlight';
      Object.assign(state.mix, Object.fromEntries(Object.entries(voiceMix({ voiceIds: singing.map((p) => p.id), instrumentIds: score.parts.filter((p) => p.kind === 'instrument').map((p) => p.id), selected: state.voices, mode: state.mode, instrumentsOn: true, hearOthers: state.hearOthers })).map(([id, m]) => [id, { ...DEFAULT_MIX, ...m }])));
    }
    if (settings.loop) {
      const from = score.measures.findIndex((m) => m.number === settings.loop!.from);
      const to = score.measures.findIndex((m) => m.number === settings.loop!.to);
      if (from >= 0 && to >= from) state.loop = { from, to, on: true };
    }
  }

  async function showNotation(xml: string, score: Score, task?: LoadingTask): Promise<void> {
    notationStatus.textContent = t('notation.loading');
    try {
      const [{ NotationView }, { followerFromQuery }] = await Promise.all([retryImport(() => import('../notation/osmd-view')), retryImport(() => import('../notation/flow'))]);
      task?.progress(0.7);
      if (state.xml !== xml || state.score !== score) return;
      if (!state.view) {
        state.view = new NotationView(sheet);
        state.view.setFollowerSettings(followerFromQuery(options.search));
      }
      fitSheet();
      await state.view.load(withoutScoreNotes(xml), score, state.layout, state.timeline, state.noteNames ? getLocale() : undefined);
      state.view.emphasizePart(emphasized());
      state.view.markMeasures(state.loop.on ? { from: state.loop.from, to: state.loop.to } : null);
      state.view.showOnlyPart(shownParts());
      state.view.followParts(state.voices);
      notationStatus.textContent = '';
    } catch (error) {
      console.error(error);
      notationStatus.textContent = t('notation.error');
    }
  }

  // ---- Minhas músicas ------------------------------------------------------
  const library = deviceLibrary();
  let rememberTimer = 0;
  /** Songs the singer answered "Agora não" for, in this visit. */
  const declined = new Set<string>();
  /** Keeps a song in Minhas músicas (from the question or the menus). */
  async function saveSong(id: string | undefined): Promise<void> {
    savePrompt.hidden = true;
    if (!id) return;
    try {
      await library.update(id, { saved: true });
      const savedNote = () => t('library.saved');
      say(status, savedNote);
      window.setTimeout(() => {
        if (liveTexts.get(status) === savedNote) say(status, null);
      }, 4000);
      void renderMenuSongs();
      if (!librarySheet.hidden) void renderLibrary();
    } catch {
      /* storage blocked */
    }
  }
  saveYes.addEventListener('click', () => {
    void saveSong(savePrompt.dataset.songId);
    scheduleInstallOffer(3000);
  });

  /** The song open now, when it is not saved yet: its title, for "Salvar…". */
  async function unsavedCurrent(): Promise<SavedSong | undefined> {
    if (!state.songId) return undefined;
    try {
      const song = await library.get(state.songId);
      return song && !song.saved ? song : undefined;
    } catch {
      return undefined;
    }
  }

  /** "Salvar a música aberta neste aparelho", with its title. */
  function saveCurrentButton(song: SavedSong, className: string, role?: string): HTMLButtonElement {
    const button = el('button', { type: 'button', class: className, ...(role ? { role } : {}) });
    button.innerHTML = iconSvg('download');
    const text = el('span', { class: 'menu-song-text' });
    text.append(el('span', { class: 'menu-song-title' }, t('library.saveCurrent')), el('span', { class: 'menu-song-meta' }, song.title || t('library.untitled')));
    button.append(text);
    button.addEventListener('click', () => {
      closeMenu();
      void saveSong(song.id);
    });
    return button;
  }
  saveNo.addEventListener('click', () => {
    if (savePrompt.dataset.songId) declined.add(savePrompt.dataset.songId);
    savePrompt.hidden = true;
    scheduleInstallOffer(3000);
  });

  // Installing Chorus: Chrome's own dialog where it offers one, the two taps
  // on the iPhone, nothing once installed. Offered once a session, a few
  // seconds after a score opens; "Agora não" waits two weeks.
  let installEvent: InstallPromptEvent | null = null;
  let installOffered = false;
  let installTimer = 0;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault(); // Chorus asks at a better moment
    installEvent = event as InstallPromptEvent;
    renderInstall();
    scheduleInstallOffer();
  });
  window.addEventListener('appinstalled', () => {
    installEvent = null;
    installPrompt.hidden = true;
    renderInstall();
  });
  const canInstall = () => !isInstalled() && (installEvent !== null || isAppleTouch());

  function renderInstall(): void {
    installItem.hidden = !canInstall();
    menuItem(installItem, 'install', t('install.menu'));
    installNo.textContent = t('library.notNow');
    installYes.textContent = t(installEvent ? 'install.yes' : 'install.ok');
  }

  function scheduleInstallOffer(delay = 8000): void {
    if (installOffered || !state.xml || !canInstall() || installSnoozed(Date.now())) return;
    window.clearTimeout(installTimer);
    installTimer = window.setTimeout(() => {
      // Not over another question or sheet: try again a little later.
      if (!savePrompt.hidden || !splitSheet.hidden || !settingsSheet.hidden || !librarySheet.hidden || !aboutSheet.hidden || !menu.hidden) {
        scheduleInstallOffer(4000);
        return;
      }
      showInstall();
    }, delay);
  }

  function showInstall(): void {
    if (!canInstall()) return;
    installOffered = true;
    renderInstall();
    if (installEvent) installPromptText.textContent = t('install.prompt');
    else {
      // "toque em [⬆] Compartilhar": the Safari share icon inside the text.
      const [before, after] = t('install.iosSteps').split('{icon}');
      const icon = el('span', { class: 'inline-icon', 'aria-hidden': 'true' });
      icon.innerHTML = iconSvg('iosShare');
      installPromptText.replaceChildren(before ?? '', icon, after ?? '');
    }
    installPrompt.hidden = false;
  }

  installItem.addEventListener('click', () => {
    closeMenu();
    if (installEvent) void askToInstall();
    else showInstall();
  });
  installYes.addEventListener('click', () => {
    installPrompt.hidden = true;
    if (installEvent) void askToInstall();
    else snoozeInstall(Date.now()); // the steps were read: ask again later
  });
  installNo.addEventListener('click', () => {
    installPrompt.hidden = true;
    snoozeInstall(Date.now());
  });

  async function askToInstall(): Promise<void> {
    const event = installEvent;
    if (!event) return;
    installEvent = null; // Chrome's dialog can be shown once per event
    try {
      await event.prompt();
      const choice = await event.userChoice;
      if (choice.outcome === 'dismissed') snoozeInstall(Date.now());
    } catch (error) {
      console.warn('install', error);
    }
    renderInstall();
  }

  /**
   * Saves a score just opened (by link, file or from the list) and, when it
   * was known, brings back the singer's voices, mode and key.
   */
  async function rememberSong(score: Score, xml: string, opened?: SavedSong): Promise<void> {
    try {
      const song = await library.remember({ title: score.title, composer: score.composer, xml, ...(state.piece ? { piece: state.piece } : {}) });
      state.songId = song.id;
      void renderMenuSongs();
      // A song new to the list, from a link or a file: ask once whether to keep it.
      if (!song.saved && !opened && !declined.has(song.id)) {
        savePromptText.textContent = t('library.savePrompt');
        savePrompt.dataset.songId = song.id;
        savePrompt.hidden = false;
      } else savePrompt.hidden = true;
      scheduleInstallOffer();
      const saved = opened ?? song;
      const instrumentIdsHere = score.parts.filter((p) => p.kind === 'instrument').map((p) => p.id);
      const ownInstruments = Object.fromEntries(Object.entries(saved.instruments ?? {}).filter(([id]) => instrumentIdsHere.includes(id)));
      if (Object.keys(ownInstruments).length > 0) {
        state.instrumentSettings = ownInstruments;
        applyVoiceChoice();
      }
      const singing = score.parts.filter((p) => p.kind !== 'instrument').map((p) => p.id);
      const voices = saved.voices.filter((id) => singing.includes(id));
      if (state.voices.length === 0 && voices.length > 0) {
        state.voices = voices;
        state.mode = saved.mode === 'none' ? 'highlight' : saved.mode;
        applyVoiceChoice();
      }
      if (saved.transpose && saved.xml === xml) await setTranspose(saved.transpose);
    } catch (error) {
      console.warn('Minhas músicas: not saved', error); // storage blocked: the app still works
    }
  }

  /** Records the voices, mode and key of the song in the list, shortly after a change. */
  function rememberChoices(): void {
    const id = state.songId;
    if (!id) return;
    window.clearTimeout(rememberTimer);
    rememberTimer = window.setTimeout(() => {
      void library.update(id, { voices: [...state.voices], mode: state.voices.length ? state.mode : 'none', transpose: state.transpose, instruments: { ...state.instrumentSettings } }).catch(() => undefined);
    }, 400);
  }

  /** The three songs used last, other than the one open, as menu items. */
  async function renderMenuSongs(): Promise<void> {
    let songs: SavedSong[] = [];
    try {
      songs = (await library.recent()).filter((song) => song.id !== state.songId).slice(0, 3);
    } catch {
      /* storage blocked */
    }
    const unsaved = await unsavedCurrent();
    recentSongs.replaceChildren(
      ...(unsaved ? [saveCurrentButton(unsaved, 'menu-item menu-song menu-save-current', 'menuitem')] : []),
      ...songs.map((song) => {
        const item = el('button', { type: 'button', role: 'menuitem', class: 'menu-item menu-song' });
        item.innerHTML = iconSvg('play');
        const label = el('span', { class: 'menu-song-text' });
        label.append(el('span', { class: 'menu-song-title' }, song.title || t('library.untitled')));
        if (song.composer) label.append(el('span', { class: 'menu-song-meta' }, song.composer));
        item.append(label);
        item.addEventListener('click', () => {
          closeMenu();
          void openSong(song);
        });
        return item;
      }),
    );
    menuItem(libraryItem, 'library', songs.length > 0 ? t('library.more') : t('library.button'));
  }

  async function renderLibrary(): Promise<void> {
    let songs: SavedSong[] = [];
    try {
      songs = await library.list();
    } catch {
      /* storage blocked */
    }
    const unsaved = await unsavedCurrent();
    const saveRow: HTMLElement[] = [];
    if (unsaved) {
      const row = el('li', { class: 'library-row' });
      row.append(saveCurrentButton(unsaved, 'library-open library-save-current'));
      saveRow.push(row);
    }
    if (songs.length === 0) {
      libraryList.replaceChildren(...saveRow, el('li', { class: 'library-empty' }, t('library.empty')));
      return;
    }
    const date = new Intl.DateTimeFormat(document.documentElement.lang || undefined, { day: 'numeric', month: 'short' });
    libraryList.replaceChildren(
      ...saveRow,
      ...songs.map((song) => {
        const open = el('button', { type: 'button', class: 'library-open' });
        open.append(
          el('span', { class: 'library-title' }, song.title || t('library.untitled')),
          el('span', { class: 'library-meta' }, [song.composer, t('library.lastUsed', { date: date.format(song.lastUsed) })].filter(Boolean).join(' · ')),
        );
        if (song.id === state.songId) open.setAttribute('aria-current', 'true');
        open.addEventListener('click', () => {
          toggleLibrary(false);
          void openSong(song);
        });
        const remove = el('button', { type: 'button', class: 'icon-button library-delete' });
        setIcon(remove, 'trash', t('library.delete', { title: song.title || t('library.untitled') }));
        remove.addEventListener('click', async () => {
          if (!window.confirm(t('library.deleteConfirm', { title: song.title || t('library.untitled') }))) return;
          await library.delete(song.id).catch(() => undefined);
          if (state.songId === song.id) state.songId = undefined;
          await renderLibrary();
          await renderMenuSongs();
        });
        const row = el('li', { class: 'library-row' });
        row.append(open, remove);
        return row;
      }),
    );
  }

  async function openSong(song: SavedSong): Promise<void> {
    renderStatic();
    if (state.fromLink || hasScoreInFragment(location.hash)) history.replaceState(null, '', location.pathname + location.search);
    await loadBytes(new TextEncoder().encode(song.xml), 'saved.musicxml', { isDemo: false, song });
  }

  function toggleLibrary(open = librarySheet.hidden): void {
    librarySheet.hidden = !open;
    if (open) {
      settingsSheet.hidden = true;
      renderTransport();
      void renderLibrary();
      libraryClose.focus();
    }
  }
  libraryItem.addEventListener('click', () => {
    closeMenu();
    toggleLibrary(true);
  });
  libraryClose.addEventListener('click', () => toggleLibrary(false));
  aboutItem.addEventListener('click', () => {
    closeMenu();
    settingsSheet.hidden = true;
    librarySheet.hidden = true;
    splitSheet.hidden = true;
    aboutSheet.hidden = false;
    renderTransport();
    aboutClose.focus();
  });
  aboutClose.addEventListener('click', () => {
    aboutSheet.hidden = true;
    renderTransport();
  });

  async function loadUrl(path: string, isDemo: boolean): Promise<void> {
    beginScore();
    renderStatic();
    try {
      const response = await fetch(path);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await loadBytes(new Uint8Array(await response.arrayBuffer()), path, { isDemo, scorePath: path });
    } catch (error) {
      console.error(error);
      loadFailed = true;
      say(status, () => `${t('error.title')} ${t(errorMessageKey(error))}`);
      renderStatic();
    } finally {
      endScore();
    }
  }

  async function loadFragment(hash: string): Promise<void> {
    beginScore();
    renderStatic();
    try {
      const link = await decodeScore(hash);
      const { joined, added, title } = await joinWithKept(link);
      await loadBytes(new TextEncoder().encode(joined.xml), 'link.musicxml', { isDemo: false, fromLink: true, ...(joined.piece ? { piece: joined.piece } : {}) });
      // "Piano adicionado a Baba Yetu"; "Esta música tem mais partes em outro link".
      const notes: Array<() => string> = [];
      if (added.length) notes.push(() => t('link.partsAdded', { parts: joinNames(added), title }));
      if (joined.piece && joined.piece.parts.length < joined.piece.total) notes.push(() => t('link.moreParts'));
      if (notes.length) say(status, () => notes.map((note) => note()).join(' '));
    } catch (error) {
      console.error(error);
      const code = error instanceof ImportError ? error.code : '';
      loadFailed = true;
      if (code === 'link-cut') {
        say(status, null);
        showLinkHelp(true);
      } else say(status, () => `${t('error.title')} ${t(code === 'link-old' ? 'error.link-old' : 'error.link')}`);
      renderStatic();
    } finally {
      endScore();
    }
  }

  /**
   * A link with some of a piece's parts joins the same piece already on this
   * device (opened before from another of its links): every part once, in
   * the piece's order. A different piece or version opens on its own.
   */
  async function joinWithKept(link: DecodedLink): Promise<{ joined: DecodedLink; added: string[]; title: string }> {
    if (!link.piece) return { joined: link, added: [], title: '' };
    try {
      const score = parseMusicXml(link.xml);
      const kept = await library.get(songId(score.title, score.composer, link.xml));
      if (!kept?.piece || kept.piece.id !== link.piece.id) return { joined: link, added: [], title: score.title };
      const joined = joinParts({ xml: kept.xml, piece: kept.piece }, { xml: link.xml, piece: link.piece });
      const added = link.piece.parts
        .map((place, k) => (kept.piece!.parts.includes(place) ? '' : (score.parts[k]?.name ?? '')))
        .filter(Boolean);
      return { joined, added, title: score.title };
    } catch (error) {
      console.warn('join links', error);
      return { joined: link, added: [], title: '' };
    }
  }

  window.addEventListener('hashchange', () => {
    if (hasScoreInFragment(location.hash)) {
      pending = parseSettings(location.search);
      void loadFragment(location.hash);
    }
  });

  // Set when a file comes from outside (Abrir com) while the app starts.
  let externalOpen = false;
  if (options.hash && hasScoreInFragment(options.hash)) void loadFragment(options.hash);
  else if (typeof caches !== 'undefined' && new URLSearchParams(location.search).has('shared')) void openSharedFile();
  else if (initial.score) void loadUrl(initial.score, false);
  else void openStart();

  /**
   * With no link: the song used last, with Minhas músicas over it when
   * songs were saved; the demo only on a first visit.
   */
  async function openStart(): Promise<void> {
    beginScore();
    try {
      await openStartScore();
    } finally {
      endScore();
    }
  }

  async function openStartScore(): Promise<void> {
    let last: SavedSong | undefined;
    let saved = 0;
    try {
      [last] = await library.recent();
      saved = (await library.list()).length;
    } catch {
      /* storage blocked */
    }
    if (externalOpen) return;
    if (!last) return loadUrl(DEMO_SCORE_URL, true);
    // The list greets the singer, over the song used last.
    await openSong(last);
    if (saved > 0) toggleLibrary(true);
  }
  return {
    refresh: () => {
      renderStatic();
      // Built from the library ("Salvar a música aberta"), so drawn again in
      // the new language.
      void renderMenuSongs();
      if (!librarySheet.hidden) void renderLibrary();
      if (state.view) notationStatus.textContent = '';
      tunerPanel.refresh();
      if (state.noteNames && state.xml && state.score && state.view) void showNotation(state.xml, state.score).then(renderHighlight);
    },
  };
}
