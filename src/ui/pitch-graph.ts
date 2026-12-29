import { keepAudible, releaseAudible, setCaptureAudioSession } from '../audio/ios-audio';
import { CaptureRouteGate } from '../audio/capture-route';
import { PitchGraphTone, prefetchGraphReference, type GraphToneMode } from '../audio/pitch-graph-tone';
import { pitchGraphLink, type GraphSelection } from '../share/pitch-graph-link';
import { iconSvg } from './icons';
import { getLocale, t, type MessageKey } from '../i18n';
import { writtenNoteName } from '../notation/note-names';
import { TunerCapture, browserCaptureDeps, type CaptureDeps, type CaptureState } from '../tuner/capture';
import { IN_TUNE_CENTS, midiHz } from '../tuner/pitch';
import { appendPitch, frequencyAt, pitchPlot, type PitchPoint } from '../tuner/pitch-history';

const NS = 'http://www.w3.org/2000/svg';
const STEPS = ['C', 'C', 'D', 'D', 'E', 'F', 'F', 'G', 'G', 'A', 'A', 'B'];
const SHARPS = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];
const UPDATE_MS = 50;
const stateMessages: Record<Exclude<CaptureState, 'active'>, MessageKey> = {
  off: 'graph.micOff', requesting: 'tuner.requesting', denied: 'tuner.denied', unavailable: 'tuner.unavailable',
};

export function createPitchGraph(onClose: () => void, deps?: CaptureDeps) {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '') => {
    const node = document.createElement(tag); node.className = className; return node;
  };
  const svgEl = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string,string | number> = {}) => {
    const node = document.createElementNS(NS, tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
    return node;
  };
  const dialog = el('dialog', 'pitch-graph');
  dialog.setAttribute('aria-labelledby', 'pitch-graph-title');
  const header = el('header', 'pitch-graph-header');
  const title = el('h2'); title.id = 'pitch-graph-title';
  const close = el('button'); close.type = 'button';
  const share = el('button', 'pitch-graph-share'); share.type = 'button';
  const shareLink = el('input', 'pitch-graph-share-link'); shareLink.readOnly = true; shareLink.hidden = true;
  const actions = el('div', 'pitch-graph-actions'); actions.append(share, close);
  header.append(title, actions);
  share.addEventListener('click', async () => {
    const url = pitchGraphLink(location.href, { note: Number(note.value), octave: Number(octave.value) }, getLocale());
    try {
      if (!navigator.clipboard) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(url);
      share.textContent = t('graph.linkCopied');
    } catch {
      shareLink.value = url; shareLink.hidden = false; shareLink.focus(); shareLink.select();
    }
  });
  const controls = el('div', 'pitch-graph-controls');
  const noteLabel = el('label'), noteText = el('span'), note = el('select');
  noteLabel.append(noteText, note);
  for (let i = 0; i < 12; i++) {
    const option = el('option'); option.value = String(i); note.append(option);
  }
  const octaveLabel = el('label'), octaveText = el('span'), octave = el('select');
  octaveLabel.append(octaveText, octave);
  for (let i = 2; i <= 6; i++) {
    const option = el('option'); option.value = option.textContent = String(i); octave.append(option);
  }
  octave.value = '4';
  const targetLabel = el('span', 'pitch-graph-target');
  const toneButtons = el('div', 'pitch-graph-tone-buttons');
  const shortPlay = el('button', 'graph-play-short'), continuousPlay = el('button', 'graph-play-continuous');
  shortPlay.type = continuousPlay.type = 'button';
  toneButtons.append(shortPlay, continuousPlay);
  controls.append(noteLabel, octaveLabel, toneButtons, targetLabel);
  const headphoneHint = el('span', 'pitch-graph-headphone-hint');
  headphoneHint.hidden = true;
  const legend = el('div', 'pitch-graph-legend');
  const referenceLegend = el('span', 'graph-reference'), vocalLegend = el('span', 'graph-vocal'), bandLegend = el('span', 'graph-band');
  legend.append(referenceLegend, vocalLegend, bandLegend);
  const svg = svgEl('svg', { class: 'pitch-graph-chart', role: 'img' });
  const grid = svgEl('g'), trace = svgEl('path', { class: 'graph-trace', fill: 'none', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
  svg.append(grid, trace);
  const reading = el('output', 'pitch-graph-reading');
  const status = el('span', 'pitch-graph-status');
  const mic = el('button'); mic.type = 'button';
  const footer = el('div', 'pitch-graph-footer');
  footer.append(reading, status, mic);
  dialog.append(header, shareLink, controls, headphoneHint, legend, svg, footer);

  let points: PitchPoint[] = [], timer: number | undefined, settleUntil = 0, gridKey = '';
  const targetHz = () => midiHz((Number(octave.value) + 1) * 12 + Number(note.value));
  const hzLabel = (hz: number) => hz.toLocaleString(getLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  // Use one graph-local AudioContext for the reference and microphone. Keep
  // it alive even if microphone permission is denied, so Play still works.
  const captureDeps = deps ?? browserCaptureDeps;
  let context: AudioContext | undefined;
  const getContext = () => context ??= captureDeps.context();
  let toneMode: GraphToneMode | null = null;
  let toneFailed = false;
  let calibrationUntil = 0;
  const route = new CaptureRouteGate();
  const tone = new PitchGraphTone(getContext, (mode, failed) => {
    const previous = toneMode;
    toneMode = mode;
    toneFailed = !!failed;
    if (previous !== null || mode !== null) {
      const delay = (context?.outputLatency || context?.baseLatency || 0) * 1000;
      settleUntil = Math.max(settleUntil, performance.now() + capture.windowMs + 150 + delay);
    }
    if (mode === null) {
      capture.calibrateEcho(0);
      calibrationUntil = 0;
      releaseAudible();
    }
    renderToneButtons();
    if (dialog.open) update();
  }, () => route.ready(), mode => {
    if (!capture.echoAvailable) return;
    const duration = mode === 'short' ? 1800 : 800;
    capture.calibrateEcho(duration);
    calibrationUntil = performance.now() + duration;
    settleUntil = Math.max(settleUntil, calibrationUntil + capture.windowMs + 100);
    update();
  });
  const capture = new TunerCapture(state => {
    setCaptureAudioSession(state === 'active' || state === 'requesting');
    route.update(state);
    if (state === 'active') settleUntil = performance.now() + Math.max(250, capture.windowMs);
    if (dialog.open) update();
  }, { ...captureDeps, context: getContext, ownsContext: false });

  function draw(now: number): void {
    const width = Math.max(280, svg.clientWidth || 560), height = Math.max(220, svg.clientHeight || 320);
    const left = 58, top = 15, w = width - left - 12, h = height - top - 32;
    const target = targetHz(), plot = pitchPlot(points, target, now, w, h);
    const key = [width, height, target, plot.extent, getLocale()].join(':');
    if (key !== gridKey) {
      gridKey = key;
      svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
      grid.replaceChildren(svgEl('rect', { x: left, y: top + plot.bandTop, width: w, height: plot.bandBottom - plot.bandTop, class: 'graph-green-band' }));
      for (const cents of [plot.extent, plot.extent / 2, 0, -plot.extent / 2, -plot.extent]) {
        const y = top + plot.y(cents);
        grid.append(svgEl('line', { x1: left, x2: left + w, y1: y, y2: y, class: cents === 0 ? 'graph-setpoint' : 'graph-gridline' }));
        const label = svgEl('text', { x: left - 6, y: y + 4, 'text-anchor': 'end' });
        label.textContent = hzLabel(frequencyAt(target, cents));
        grid.append(label);
      }
      for (let i = 0; i <= 5; i++) {
        const x = left + w * i / 5;
        grid.append(svgEl('line', { x1: x, x2: x, y1: top, y2: top + h, class: 'graph-gridline graph-time-line' }));
        const label = svgEl('text', { x, y: top + h + 20, 'text-anchor': i === 5 ? 'end' : i === 0 ? 'start' : 'middle' });
        label.textContent = `${i * 2 - 10} s`; grid.append(label);
      }
    }
    trace.setAttribute('transform', `translate(${left} ${top})`);
    trace.setAttribute('d', plot.path);
  }

  function update(): void {
    if (!dialog.open) return;
    const now = performance.now();
    let hz: number | null = null;
    if (capture.state === 'active' && toneMode !== 'short' && now >= settleUntil) {
      try { hz = capture.sample()?.hz ?? null; } catch { capture.stop(); return; }
    }
    appendPitch(points, now, hz);
    draw(now);
    reading.textContent = hz === null ? '— Hz' : `${hzLabel(hz)} Hz`;
    status.textContent = t(toneFailed ? 'error.audio' : toneMode === 'short' || now < calibrationUntil ? 'tuner.reference'
      : capture.state !== 'active' ? stateMessages[capture.state] : hz === null ? 'tuner.noSignal' : 'graph.live');
    mic.hidden = capture.state === 'active' || capture.state === 'requesting';
  }

  function changeTarget(): void {
    tone.stop();
    toneFailed = false;
    capture.setTargetHz(targetHz());
    prefetchGraphReference(targetHz());
    share.textContent = t('graph.copyLink');
    shareLink.hidden = true;
    settleUntil = Math.max(settleUntil, performance.now() + Math.max(250, capture.windowMs));
    points = [];
    targetLabel.textContent = `${hzLabel(targetHz())} Hz`;
    update();
  }
  note.addEventListener('change', changeTarget);
  octave.addEventListener('change', changeTarget);
  function renderToneButtons(): void {
    for (const [button, mode, label, shortLabel] of [
      [shortPlay, 'short', 'graph.playShort', 'graph.shortLabel'],
      [continuousPlay, 'continuous', 'graph.playContinuous', 'graph.continuousLabel'],
    ] as const) {
      const playing = toneMode === mode;
      button.innerHTML = iconSvg(playing ? 'pause' : 'play');
      const text = el('span');
      text.textContent = t(shortLabel);
      button.append(text);
      button.setAttribute('aria-pressed', String(playing));
      button.setAttribute('aria-label', t(playing ? 'graph.pause' : label));
      button.title = t(playing ? 'graph.pause' : label);
    }
    headphoneHint.hidden = toneMode !== 'continuous';
    headphoneHint.textContent = t('graph.headphones');
  }
  function toggleTone(mode: GraphToneMode): void {
    if (!dialog.open || document.hidden) return;
    if (toneMode === mode) { tone.stop(); return; }
    // Unlock/resume synchronously from the click. Continuous mode leaves
    // capture on; headphones are recommended until adaptive AEC is added.
    tone.stop();
    keepAudible(capture.state === 'active' || capture.state === 'requesting');
    void tone.play(targetHz(), mode);
  }
  shortPlay.addEventListener('click', () => toggleTone('short'));
  continuousPlay.addEventListener('click', () => toggleTone('continuous'));
  function refresh(): void {
    title.textContent = t('graph.title');
    close.textContent = t('settings.close');
    share.textContent = t('graph.copyLink');
    shareLink.setAttribute('aria-label', t('graph.copyLink'));
    noteText.textContent = t('tuner.target');
    octaveText.textContent = t('graph.octave');
    referenceLegend.textContent = t('graph.reference');
    vocalLegend.textContent = t('graph.voice');
    bandLegend.textContent = t('graph.band', { cents: IN_TUNE_CENTS });
    mic.textContent = t('graph.activate');
    renderToneButtons();
    svg.setAttribute('aria-label', t('graph.chart'));
    for (let i = 0; i < 12; i++) note.options[i]!.textContent = writtenNoteName(STEPS[i]!, SHARPS[i]!, getLocale());
    targetLabel.textContent = `${hzLabel(targetHz())} Hz`;
    if (dialog.open) update();
  }
  function stopCapture(): void {
    tone.stop();
    if (timer !== undefined) window.clearInterval(timer);
    timer = undefined;
    capture.stop();
    if (context && captureDeps.ownsContext !== false && context.state !== 'closed') void context.close().catch(() => undefined);
    context = undefined;
  }
  function activate(): void {
    if (!dialog.open || document.hidden) return;
    if (timer === undefined) timer = window.setInterval(update, UPDATE_MS);
    void capture.start();
  }
  function dismiss(): void {
    if (!dialog.open) return;
    dialog.close();
    stopCapture();
    points = [];
    onClose();
  }
  close.addEventListener('click', dismiss);
  dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
  mic.addEventListener('click', activate);
  document.addEventListener('visibilitychange', () => { if (document.hidden && dialog.open) stopCapture(); });
  window.addEventListener('pagehide', () => { if (dialog.open) stopCapture(); });
  refresh();
  return {
    element: dialog, isOpen: () => dialog.open, refresh, close: dismiss,
    open(activateMic = true, selected?: GraphSelection) {
      if (dialog.open) return;
      points = []; gridKey = '';
      if (selected) { note.value = String(selected.note); octave.value = String(selected.octave); }
      dialog.showModal();
      changeTarget();
      if (activateMic) activate();
    },
  };
}
