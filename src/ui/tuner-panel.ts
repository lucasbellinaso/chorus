import { CaptureRouteGate } from '../audio/capture-route';
import { setCaptureAudioSession } from '../audio/ios-audio';
import { getLocale, t, type MessageKey } from '../i18n';
import type { Score } from '../model/score';
import { TunerCapture, type CaptureState, type CaptureDeps } from '../tuner/capture';
import { centsFromTarget, IN_TUNE_CENTS, METER_CENTS, midiHz } from '../tuner/pitch';
import { GAME_ECHO_LEARN_MS, GAME_IN_TUNE_CENTS, GAME_LISTEN_MS } from '../tuner/pitch-game';
import { octaveReading, PitchStability } from '../tuner/stability';
import { targetName, type TunerTarget } from '../tuner/target';

export interface TunerSnapshot {
  target: TunerTarget;
  score?: Score;
  ms: number;
  playing: boolean;
  tempoFactor: number;
  pitchGame?: boolean;
}

export interface TunerPanel {
  element: HTMLElement;
  setVisible(visible: boolean): void;
  /** Start from an explicit tuner setting, note tap or playback gesture. */
  activate(): void;
  /** Wait for permission/route settling before starting musical audio. */
  waitForAudioReady(): Promise<void>;
  captureInUse(): boolean;
  captureActive(): boolean;
  cancelPendingCapture(): void;
  stopCapture(): void;
  /** Do not analyze the reference tone or its acoustic tail. */
  setReferencePlaying(playing: boolean, outputDelayMs?: number): void;
  refresh(): void;
}

const UPDATE_MS = 50;
const AUDIO_SETTLE_MS = 300;

export function createTunerPanel(snapshot: () => TunerSnapshot, deps?: CaptureDeps, monitorMuted: (muted: boolean) => void = () => undefined, onSample?: (snapshot: TunerSnapshot, inTune: boolean) => void): TunerPanel {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string) => {
    const node = document.createElement(tag);
    node.className = className;
    return node;
  };
  const panel = el('aside', 'tuner-panel');
  panel.hidden = true;
  panel.id = 'tuner-panel';
  const title = el('strong', 'tuner-title');
  const targetLabel = el('span', 'tuner-target-label');
  const target = el('strong', 'tuner-target');
  const hz = el('span', 'tuner-hz');
  const gauge = el('div', 'tuner-gauge');
  gauge.setAttribute('aria-hidden', 'true');
  const top = el('span', 'tuner-scale top');
  top.textContent = '+';
  const bottom = el('span', 'tuner-scale bottom');
  bottom.textContent = '−';
  const track = el('div', 'tuner-track');
  const band = el('div', 'tuner-band');
  const bandInset = 50 * (1 - IN_TUNE_CENTS / METER_CENTS);
  band.style.top = band.style.bottom = `${bandInset}%`;
  const center = el('div', 'tuner-center');
  const pointer = el('div', 'tuner-pointer');
  pointer.hidden = true;
  track.append(band, center, pointer);
  gauge.append(top, track, bottom);
  const reading = el('output', 'tuner-reading');
  const octave = el('span', 'tuner-octave');
  octave.hidden = true;
  const status = el('span', 'tuner-status');
  status.setAttribute('aria-live', 'off'); // avoid announcing every pitch sample
  const monitor = el('button', 'tuner-monitor');
  monitor.type = 'button';
  const hint = el('span', 'tuner-hint');
  panel.append(title, targetLabel, target, hz, gauge, reading, octave, status, monitor, hint);

  let timer: number | undefined;
  let last: TunerSnapshot | undefined;
  let previousKey = '';
  let settleUntil = 0;
  let hearApp = true;
  let muted = false;
  let audioSettlesAt = 0;
  let referencePlaying = false;
  let echoKey = '';
  let referenceSettlesAt = 0;
  const stability = new PitchStability();
  function clearIndicator(): void {
    stability.reset();
    pointer.hidden = true;
    octave.hidden = true;
    reading.textContent = '—';
    panel.removeAttribute('data-tuning');
  }
  function resetMeasurement(): void {
    previousKey = '';
    last = undefined;
    clearIndicator();
  }
  const route = new CaptureRouteGate();
  const capture = new TunerCapture((state) => {
    setCaptureAudioSession(state === 'requesting' || state === 'active');
    route.update(state);
    setMonitor(state === 'active' && !hearApp);
    resetMeasurement();
    if (!panel.hidden) update();
  }, deps);
  function setMonitor(next: boolean): void {
    if (muted !== next) {
      muted = next;
      monitorMuted(next);
      audioSettlesAt = performance.now() + AUDIO_SETTLE_MS;
      resetMeasurement();
    }
  }
  const captureStatus: Record<Exclude<CaptureState, 'active'>, MessageKey> = {
    off: 'tuner.off', requesting: 'tuner.requesting', denied: 'tuner.denied', unavailable: 'tuner.unavailable',
  };

  function update(): void {
    if (panel.hidden) return;
    const s = snapshot();
    const inTune = measure(s);
    onSample?.(s, inTune);
  }

  function measure(s: TunerSnapshot): boolean {
    if (s.pitchGame && !hearApp) { hearApp = true; setMonitor(false); }
    const tolerance = s.pitchGame ? GAME_IN_TUNE_CENTS : IN_TUNE_CENTS;
    const inset = `${50 * (1 - tolerance / METER_CENTS)}%`;
    if (band.style.top !== inset) band.style.top = band.style.bottom = inset;
    const note = s.target.kind === 'note' ? s.target : undefined;
    capture.setTargetHz(note ? midiHz(note.midi) : undefined);
    // Learn only while listening to an isolated tap or the initial portion
    // of each game note. Ordinary singing never updates the echo model.
    const gameLearning = !!(s.pitchGame && s.playing && note && s.ms - note.startMs < GAME_ECHO_LEARN_MS);
    const nextEchoKey = capture.state !== 'active' ? '' : referencePlaying ? 'tap'
      : gameLearning && note ? `game:${note.eventId}:${note.startMs}` : '';
    if (nextEchoKey !== echoKey) {
      echoKey = nextEchoKey;
      capture.calibrateEcho(nextEchoKey === 'tap' ? 1800 : nextEchoKey && note
        ? Math.max(0, GAME_ECHO_LEARN_MS - (s.ms - note.startMs)) / s.tempoFactor : 0);
    }
    panel.dataset.capture = capture.state;
    title.textContent = t('tuner.title');
    panel.setAttribute('aria-label', t('tuner.title'));
    targetLabel.textContent = t('tuner.target');
    target.textContent = note ? targetName(note, s.score, getLocale()) : '—';
    hz.textContent = note ? t('tuner.hz', { hz: Math.round(midiHz(note.midi)) }) : '';
    const guardMs = Math.max(UPDATE_MS, capture.windowMs);
    const key = note ? `${note.partId}:${note.midi}:${note.startMs}` : s.target.kind;
    // Avoid comparing the sample window from the previous target or from
    // before a seek. Pause/resume also changes the time reference.
    const timeJump = last && Math.abs(s.ms - last.ms) > (s.playing ? 300 * Math.max(1, s.tempoFactor) : 1);
    if (key !== previousKey || last?.score !== s.score || last?.playing !== s.playing || last?.pitchGame !== s.pitchGame || timeJump) {
      clearIndicator();
      settleUntil = performance.now() + guardMs;
    }
    last = s;
    previousKey = key;
    monitor.textContent = t(hearApp ? 'tuner.monitorOn' : 'tuner.monitorOff');
    monitor.setAttribute('aria-pressed', String(hearApp));
    monitor.hidden = capture.state !== 'active' || !!s.pitchGame;
    hint.hidden = capture.state !== 'active';
    hint.textContent = t(s.pitchGame ? 'game.tunerHint' : !s.playing ? 'tuner.tapNote' : hearApp ? 'tuner.headphones' : 'tuner.silentHint');
    if (capture.state !== 'active') {
      clearIndicator();
      status.textContent = t(captureStatus[capture.state]);
      return false;
    }
    if (!note) {
      clearIndicator();
      status.textContent = t(`tuner.${s.target.kind === 'note' ? 'rest' : s.target.kind}`);
      return false;
    }
    if (referencePlaying || gameLearning) {
      clearIndicator();
      status.textContent = t('tuner.reference');
      return false;
    }
    // Analysis frames cover the preceding ~170–185 ms of microphone audio.
    // Don't judge the beginning of a new target or a note crossed by a seek.
    if (performance.now() < Math.max(settleUntil, audioSettlesAt, referenceSettlesAt) || (s.playing && s.ms - note.startMs < Math.max(guardMs * s.tempoFactor, s.pitchGame ? GAME_LISTEN_MS : 0))) {
      clearIndicator();
      status.textContent = t('tuner.listening');
      return false;
    }
    let estimate;
    try { estimate = capture.sample(); } catch { capture.stop(); return false; }
    if (!estimate) {
      clearIndicator();
      status.textContent = t('tuner.noSignal');
      return false;
    }
    const cents = centsFromTarget(estimate.hz, note.midi);
    if (!Number.isFinite(cents)) {
      clearIndicator();
      status.textContent = t('tuner.noSignal');
      return false;
    }
    const result = stability.push(cents, performance.now());
    if (!result) {
      pointer.hidden = true;
      octave.hidden = true;
      reading.textContent = '—';
      panel.removeAttribute('data-tuning');
      status.textContent = t('tuner.listening');
      return false;
    }
    const rounded = Math.round(result.cents);
    reading.textContent = `${rounded > 0 ? '+' : ''}${rounded} ¢`;
    octave.hidden = result.octaves === 0;
    octave.textContent = result.octaves === 0 ? '' : t(
      result.octaves > 0 ? (result.octaves === 1 ? 'tuner.octaveAbove' : 'tuner.octavesAbove')
        : (result.octaves === -1 ? 'tuner.octaveBelow' : 'tuner.octavesBelow'),
      { count: Math.abs(result.octaves) },
    );
    // Use the same game band for the gauge and scoring. A fresh raw
    // estimate must also fit, so smoothing cannot score a wrong note
    // or keep credit after the singer leaves the green region.
    const rawCents = octaveReading(cents).cents;
    const gameInTune = Math.abs(result.cents) <= tolerance && Math.abs(rawCents) <= tolerance;
    const gameError = Math.abs(rawCents) > tolerance ? rawCents : result.cents;
    const tuning = s.pitchGame ? (gameInTune ? 'inTune' : gameError < 0 ? 'flat' : 'sharp') : result.status;
    status.textContent = t(`tuner.${tuning}`);
    pointer.style.top = `${50 - 50 * Math.max(-1, Math.min(1, result.cents / METER_CENTS))}%`;
    pointer.hidden = false;
    panel.dataset.tuning = tuning;
    return s.pitchGame ? gameInTune : result.status === 'inTune' && gameInTune;
  }

  function stopTimer(): void {
    if (timer !== undefined) window.clearInterval(timer);
    timer = undefined;
  }
  function startTimer(): void {
    if (timer === undefined && !panel.hidden && !document.hidden) timer = window.setInterval(update, UPDATE_MS);
  }
  monitor.addEventListener('click', () => {
    if (capture.state !== 'active') return;
    hearApp = !hearApp;
    setMonitor(!hearApp);
    update();
  });
  function activate(): void {
    if (panel.hidden || document.hidden || capture.state === 'active' || capture.state === 'requesting') return;
    hearApp = true;
    void capture.start();
  }
  // Do not resume microphone access automatically when returning to the app.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { capture.stop(); stopTimer(); }
    else if (!panel.hidden) { update(); startTimer(); }
  });
  window.addEventListener('pagehide', () => { capture.stop(); stopTimer(); });
  window.addEventListener('pageshow', () => { if (!panel.hidden) { update(); startTimer(); } });

  return {
    element: panel,
    setVisible(visible) {
      panel.hidden = !visible;
      if (!visible) { stopTimer(); capture.stop(); echoKey = ''; resetMeasurement(); }
      else { update(); startTimer(); }
    },
    activate,
    waitForAudioReady: () => route.ready(),
    captureInUse: () => route.inUse,
    captureActive: () => capture.state === 'active',
    cancelPendingCapture() { if (capture.state === 'requesting') capture.stop(); },
    setReferencePlaying(playing, outputDelayMs = 0) {
      referencePlaying = playing;
      if (!playing) referenceSettlesAt = performance.now() + Math.max(185, capture.windowMs) + 150 + outputDelayMs;
      resetMeasurement();
      if (!panel.hidden) update();
    },
    stopCapture() { capture.stop(); resetMeasurement(); if (!panel.hidden) update(); },
    refresh() { if (!panel.hidden) update(); },
  };
}
