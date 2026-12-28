import { getLocale, t, type MessageKey } from '../i18n';
import type { Score } from '../model/score';
import { TunerCapture, type CaptureState, type CaptureDeps } from '../tuner/capture';
import { centsFromTarget, METER_CENTS, midiHz, tuningStatus } from '../tuner/pitch';
import { targetName, type TunerTarget } from '../tuner/target';

export interface TunerSnapshot {
  target: TunerTarget;
  score?: Score;
  ms: number;
  playing: boolean;
  tempoFactor: number;
}

export interface TunerPanel {
  element: HTMLElement;
  setVisible(visible: boolean): void;
  stopCapture(): void;
  refresh(): void;
}

const UPDATE_MS = 100;

export function createTunerPanel(snapshot: () => TunerSnapshot, deps?: CaptureDeps): TunerPanel {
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
  const center = el('div', 'tuner-center');
  const pointer = el('div', 'tuner-pointer');
  pointer.hidden = true;
  track.append(band, center, pointer);
  gauge.append(top, track, bottom);
  const reading = el('output', 'tuner-reading');
  const status = el('span', 'tuner-status');
  status.setAttribute('aria-live', 'off'); // avoid announcing every pitch sample
  const mic = el('button', 'tuner-mic');
  mic.type = 'button';
  const hint = el('span', 'tuner-hint');
  panel.append(title, targetLabel, target, hz, gauge, reading, status, mic, hint);

  let timer: number | undefined;
  let last: TunerSnapshot | undefined;
  let previousKey = '';
  let settleUntil = 0;
  let values: number[] = [];
  function clearIndicator(): void {
    values = [];
    pointer.hidden = true;
    reading.textContent = '—';
    panel.removeAttribute('data-tuning');
  }
  function resetMeasurement(): void {
    previousKey = '';
    last = undefined;
    clearIndicator();
  }
  const capture = new TunerCapture(() => {
    resetMeasurement();
    if (!panel.hidden) update();
  }, deps);
  const micLabel: Record<CaptureState, MessageKey> = {
    off: 'tuner.activate', requesting: 'tuner.cancel', active: 'tuner.stop',
    denied: 'tuner.activate', unavailable: 'tuner.activate',
  };
  const captureStatus: Record<Exclude<CaptureState, 'active'>, MessageKey> = {
    off: 'tuner.off', requesting: 'tuner.requesting', denied: 'tuner.denied', unavailable: 'tuner.unavailable',
  };

  function update(): void {
    if (panel.hidden) return;
    const s = snapshot();
    const note = s.target.kind === 'note' ? s.target : undefined;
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
    if (key !== previousKey || last?.score !== s.score || last?.playing !== s.playing || timeJump) {
      clearIndicator();
      settleUntil = performance.now() + guardMs;
    }
    last = s;
    previousKey = key;
    mic.textContent = t(micLabel[capture.state]);
    mic.setAttribute('aria-label', t(micLabel[capture.state]));
    hint.textContent = t('tuner.headphones');
    if (capture.state !== 'active') {
      clearIndicator();
      status.textContent = t(captureStatus[capture.state]);
      return;
    }
    if (!note) {
      clearIndicator();
      status.textContent = t(`tuner.${s.target.kind === 'note' ? 'rest' : s.target.kind}`);
      return;
    }
    // Analysis frames cover the preceding ~85–100 ms of microphone audio.
    // Don't judge the beginning of a new target or a note crossed by a seek.
    if (performance.now() < settleUntil || (s.playing && s.ms - note.startMs < guardMs * s.tempoFactor)) {
      clearIndicator();
      status.textContent = t('tuner.listening');
      return;
    }
    let estimate;
    try { estimate = capture.sample(); } catch { capture.stop(); return; }
    if (!estimate) {
      clearIndicator();
      status.textContent = t('tuner.noSignal');
      return;
    }
    const cents = centsFromTarget(estimate.hz, note.midi);
    if (!Number.isFinite(cents)) {
      clearIndicator();
      status.textContent = t('tuner.noSignal');
      return;
    }
    // Median of at most three recent measurements, then reset on silence,
    // target changes or large frequency jumps (e.g. singing a different octave).
    if (values.length && Math.abs(cents - values[values.length - 1]!) > 100) values = [];
    values.push(cents);
    if (values.length > 3) values.shift();
    const sorted = [...values].sort((a, b) => a - b);
    const smoothed = sorted.length === 2 ? (sorted[0]! + sorted[1]!) / 2 : sorted[Math.floor(sorted.length / 2)]!;
    const result = tuningStatus(smoothed);
    const rounded = Math.round(smoothed);
    reading.textContent = `${rounded > 0 ? '+' : ''}${rounded} ¢`;
    status.textContent = t(`tuner.${result}`);
    pointer.style.top = `${50 - 50 * Math.max(-1, Math.min(1, smoothed / METER_CENTS))}%`;
    pointer.hidden = false;
    panel.dataset.tuning = result;
  }

  function stopTimer(): void {
    if (timer !== undefined) window.clearInterval(timer);
    timer = undefined;
  }
  function startTimer(): void {
    if (timer === undefined && !panel.hidden && !document.hidden) timer = window.setInterval(update, UPDATE_MS);
  }
  mic.addEventListener('click', () => {
    if (capture.state === 'active' || capture.state === 'requesting') capture.stop();
    else if (!panel.hidden && !document.hidden) void capture.start();
  });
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
      if (!visible) { stopTimer(); capture.stop(); resetMeasurement(); }
      else { update(); startTimer(); }
    },
    stopCapture() { capture.stop(); resetMeasurement(); if (!panel.hidden) update(); },
    refresh() { if (!panel.hidden) update(); },
  };
}
