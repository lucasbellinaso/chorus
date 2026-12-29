// OpenSheetMusicDisplay adapter. Renders MusicXML to SVG, describes every
// drawn note and rest for the render map, and highlights sounding events by
// toggling a CSS class on their SVG groups (no re-render while playing).
// OSMD is imported on demand so the page shell loads first.
import type { Score } from '../model/score';
import type { Locale } from '../i18n';
import { CUP_MARKER, CUP_STEPS, withGameCups } from './game-cups';
import type { PitchGame } from '../tuner/pitch-game';
import { withNoteNames } from './note-names';
import type { PlaybackTimeline } from '../timeline/timeline';
import { FlowFollower, buildFlowTrack, type FollowerSettings, flowSpeed, flowX, type FlowTrack, type MeasureSpan, flowTimeAt } from './flow';
import { buildRenderMap, type GlyphInfo, type RenderMap } from './render-map';
import { revealOffsets, unionBox, visibleArea } from './reveal';
import { NoteHitIndex, noteHead, tapRadius } from './note-hit';

/** Page: systems stacked down the page. Flow: one line sliding under a fixed playhead. */
export type NotationLayout = 'page' | 'flow';
const UNIT_IN_PIXELS = 10; // OSMD drawing unit, before zoom

type OsmdModule = typeof import('opensheetmusicdisplay');
type Osmd = InstanceType<OsmdModule['OpenSheetMusicDisplay']>;

const ACTIVE_CLASS = 'chorus-active';
const DIMMED_CLASS = 'chorus-dimmed';
const LOOP_CLASS = 'chorus-loop';
// MusicXML pitch names indexed by OSMD's NoteEnum value (semitones above C).
const STEP_BY_SEMITONE: Record<number, string> = { 0: 'C', 2: 'D', 4: 'E', 5: 'F', 7: 'G', 9: 'A', 11: 'B' };

let modulePromise: Promise<OsmdModule> | undefined;
function loadOsmd(): Promise<OsmdModule> {
  modulePromise ??= import('opensheetmusicdisplay');
  return modulePromise;
}

/** Walks OSMD's graphical sheet and describes every drawn note and rest. */
export function collectGlyphs(osmd: Osmd, OctaveXmlDifference: number): GlyphInfo<Element>[] {
  const glyphs: GlyphInfo<Element>[] = [];
  const instruments = osmd.Sheet.Instruments;
  for (const row of osmd.GraphicSheet.MeasureList) {
    for (const measure of row) {
      if (!measure) continue;
      for (const staffEntry of measure.staffEntries) {
        for (const gve of staffEntry.graphicalVoiceEntries) {
          for (const gNote of gve.notes) {
            const note = gNote.sourceNote;
            const voiceEntry = note.ParentVoiceEntry;
            if (voiceEntry.IsGrace || note.IsCueNote) continue;
            const element = (gNote as unknown as { getSVGGElement(): SVGGElement | undefined }).getSVGGElement();
            if (!element) continue;
            const pitch = note.isRest() ? undefined : note.Pitch;
            const glyph: GlyphInfo<Element> = {
              partIndex: instruments.indexOf(note.ParentStaff.ParentInstrument),
              measureIndex: note.SourceMeasure.measureListIndex,
              onset: voiceEntry.Timestamp.RealValue,
              voice: voiceEntry.ParentVoice.VoiceId,
              isRest: note.isRest(),
              element,
            };
            const words = staffEntry.LyricsEntries.filter((l) => l.LyricsEntry.Parent === voiceEntry)
              .map((l) => l.GraphicalLabel.SVGNode)
              .filter((n): n is Element => n instanceof Element);
            if (words.length > 0) glyph.lyrics = words;
            if (pitch) {
              glyph.step = STEP_BY_SEMITONE[pitch.FundamentalNote];
              glyph.octave = pitch.Octave + OctaveXmlDifference;
            }
            glyphs.push(glyph);
          }
        }
      }
    }
  }
  return glyphs;
}

/** One part, several, or null/empty for all. */
function toPartSet(parts: string | string[] | null): Set<string> | null {
  if (parts === null) return null;
  const list = typeof parts === 'string' ? [parts] : parts;
  return list.length > 0 ? new Set(list) : null;
}

/** OSMD spacing, in its units of a tenth of a staff's height, for each layout. */
/** Largest zoom of the flow line on a computer screen. */
const MAX_DESKTOP_ZOOM = 1.8;
/**
 * Smallest zoom of the flow line, so notes and lyrics stay readable however
 * many staves there are; below it the score box scrolls up and down instead.
 * At zoom 1 a staff space (the gap between two lines) is 10 px. A computer
 * keeps 8.5 px, about what four voices get on a 1366 × 768 screen; a phone
 * held upright 6 px, about what four voices get there; a phone held
 * sideways 4.4 px, as before.
 */
export function minFlowZoom(box: { desktop: boolean; height: number }): number {
  if (box.desktop) return 0.85;
  return box.height < 340 ? 0.44 : 0.6;
}
/** A wide screen with a mouse, where the score box is tall. */
function bigScreen(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1024px) and (pointer: fine)').matches;
}

const PAGE_SPACING = { PageTopMargin: 5, PageBottomMargin: 5, StaffDistance: 7, BetweenStaffDistance: 5, MinSkyBottomDistBetweenStaves: 1 };
const FLOW_SPACING = { PageTopMargin: 0.5, PageBottomMargin: 0.5, StaffDistance: 3, BetweenStaffDistance: 2.5, MinSkyBottomDistBetweenStaves: 0.5 };

export class NotationView {
  private osmd: Osmd | undefined;
  private score: Score | undefined;
  private map: RenderMap<Element> = { elements: new Map(), lyrics: new Map(), unmatched: 0 };
  private owners = new Map<Element, string>();
  private hits: NoteHitIndex | undefined;
  private active = new Set<string>();
  private emphasizedParts: Set<string> | null = null;
  private focusParts: Set<string> | null = null;
  private resizeObserver: ResizeObserver | undefined;
  private lastWidth = 0;
  private renderTimer = 0;
  private octaveXmlDifference = 3;
  private xml = '';
  private gameCups: PitchGame | undefined;
  private noteNamesLocale: Locale | undefined;
  private loadQueue: Promise<void> = Promise.resolve();
  private layout: NotationLayout = 'page';
  private timeline: PlaybackTimeline | undefined;
  private track: FlowTrack = { times: [], xs: [], slopes: [] };
  private lastOffset = Number.NaN;
  /** Offset for the playback position, before any look-around drag. */
  private baseOffset = Number.NaN;
  /** Reference x of the last frame, for the speed the score moves at while paused. */
  private lastXr = Number.NaN;
  private onlyParts: Set<string> | null = null;
  private loopMarks: { from: number; to: number } | null = null;
  /** The moving drawing and the box width, cached so a frame reads no layout. */
  private page: HTMLElement | null = null;
  private boxWidth = 0;
  private follower = new FlowFollower();
  private lastFrameAt = 0;
  /** Tracking error of the last frame: score position minus reference, px and ms. */
  readonly trackingError = { px: 0, ms: 0 };

  constructor(private readonly container: HTMLElement) {}

  /** Tunes the closed-loop follower of the moving line. */
  setFollowerSettings(settings: FollowerSettings): void {
    this.follower.settings = { ...settings };
  }

  get followerSettings(): FollowerSettings {
    return { ...this.follower.settings };
  }

  get currentLayout(): NotationLayout {
    return this.layout;
  }

  async load(xml: string, score: Score, layout: NotationLayout = this.layout, timeline?: PlaybackTimeline, noteNamesLocale?: Locale, gameCups?: PitchGame): Promise<void> {
    // Serialize score/layout/label reloads; OSMD mutates one graphical sheet.
    const pending = this.loadQueue.then(() => this.loadNow(xml, score, layout, timeline, noteNamesLocale, gameCups));
    this.loadQueue = pending.catch(() => undefined);
    return pending;
  }

  private async loadNow(xml: string, score: Score, layout: NotationLayout, timeline: PlaybackTimeline | undefined, noteNamesLocale: Locale | undefined, gameCups?: PitchGame): Promise<void> {
    const { OpenSheetMusicDisplay, Pitch } = await loadOsmd();
    this.octaveXmlDifference = Pitch.OctaveXmlDifference;
    this.score = score;
    this.xml = xml;
    this.noteNamesLocale = noteNamesLocale;
    this.gameCups = gameCups;
    this.layout = layout;
    this.timeline = timeline;
    this.osmd ??= new OpenSheetMusicDisplay(this.container, {
      backend: 'svg',
      autoResize: false, // we re-render ourselves so the render map stays in step
      drawTitle: false,
      drawSubtitle: false,
      drawComposer: false,
      drawLyricist: false,
      drawCredits: false,
      drawPartNames: true,
      drawPartAbbreviations: true,
      followCursor: false,
    });
    // OSMD reads this option at load time only, so switching layout reloads.
    this.osmd.setOptions({ renderSingleHorizontalStaffline: layout === 'flow' });
    this.container.classList.toggle('flow', layout === 'flow');
    // A score without beams (as compact links send it): group the notes by
    // the beat, as a printed score would.
    this.osmd.setOptions({ autoBeam: !/<beam[\s>]/.test(xml) });
    let displayXml = noteNamesLocale ? withNoteNames(xml, score, noteNamesLocale) : xml;
    if (gameCups) displayXml = withGameCups(displayXml);
    await this.osmd.load(displayXml);
    this.applySpacing(layout);
    this.applyPartVisibility();
    this.render();
    if (!this.resizeObserver && typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        const width = this.container.clientWidth;
        this.boxWidth = width;
        this.lastOffset = Number.NaN;
        if (Math.abs(width - this.lastWidth) < 8) return; // in flow layout this catches turning the phone
        window.clearTimeout(this.renderTimer);
        this.renderTimer = window.setTimeout(() => this.render(), 150);
      });
      this.resizeObserver.observe(this.container);
    }
  }

  /**
   * Flow layout keeps little white space around the line: thin margins above
   * the first staff (the tempo mark still fits) and below the last, and
   * staves as close as their notes, lyrics and marks allow, so more of the
   * score box is music. Page layout keeps OSMD's own spacing.
   */
  private applySpacing(layout: NotationLayout): void {
    if (!this.osmd) return;
    Object.assign(this.osmd.EngravingRules, layout === 'flow' ? FLOW_SPACING : PAGE_SPACING);
  }

  /** Draws the score at the container's current width and rebuilds the render map. */
  render(): void {
    if (!this.osmd || !this.score) return;
    this.lastWidth = this.container.clientWidth;
    this.osmd.zoom = 1;
    this.osmd.render();
    if (this.layout === 'flow') this.fitFlowHeight();
    this.map = buildRenderMap(this.score, collectGlyphs(this.osmd, this.octaveXmlDifference));
    this.updateGameCups();
    this.owners = new Map();
    for (const [id, els] of this.map.elements) for (const el of els) this.owners.set(el, id);
    const previous = this.active;
    this.active = new Set();
    this.highlight(previous);
    this.applyEmphasis();
    this.applyLoopMarks();
    this.hits = new NoteHitIndex(this.map.elements, new Map(this.score.events
      .filter(event => event.kind !== 'rest').map(event => [event.id, event.partId])));
    this.buildTrack();
    this.revealFocus();
  }

  /**
   * Flow layout: on a short screen (a phone turned sideways) shrink the line
   * so every staff fits the score box's height; on a computer grow it, up
   * to 1.8 times, to fill that height. Shrinking stops at minFlowZoom; with
   * more staves than that fits, the score box scrolls up and down.
   */
  private fitFlowHeight(): void {
    const svg = this.container.querySelector('svg');
    const limit = Number.parseFloat(getComputedStyle(this.container).maxHeight);
    if (!this.osmd || !svg || !Number.isFinite(limit) || limit <= 0) return;
    const height = svg.getBoundingClientRect().height;
    if (height <= limit) {
      // On a computer the box is tall: draw the line larger to fill it.
      const room = Math.floor((limit / height) * 0.97 * 100) / 100;
      if (bigScreen() && room > 1.05) {
        this.osmd.zoom = Math.min(MAX_DESKTOP_ZOOM, room);
        this.osmd.render();
      }
      return;
    }
    // A short box (a phone held sideways) may shrink further, so every staff
    // still fits its height.
    const floor = minFlowZoom({ desktop: bigScreen(), height: limit });
    const zoom = Math.max(floor, Math.floor((limit / height) * 100) / 100);
    this.osmd.zoom = zoom;
    this.osmd.render();
  }

  /** Switches between page and flow layout, keeping the open score. */
  async setLayout(layout: NotationLayout): Promise<void> {
    if (layout === this.layout || !this.score || !this.xml) {
      this.layout = layout;
      return;
    }
    await this.load(this.xml, this.score, layout, this.timeline, this.noteNamesLocale, this.gameCups);
  }

  /** Update only the cup glyphs, never reflow the notation during playback. */
  setGameCups(cups: PitchGame): void {
    this.gameCups = cups;
    this.updateGameCups();
  }

  private updateGameCups(): void {
    if (!this.gameCups) return;
    for (const [id, state] of this.gameCups.cups) {
      const steps = Math.floor(this.gameCups.progress(id) * CUP_STEPS);
      for (const word of this.map.lyrics.get(id) ?? []) {
        if (word.textContent?.trim() !== CUP_MARKER && !word.classList.contains('pitch-game-cup')) continue;
        if (word.getAttribute('data-cup') === state && word.getAttribute('data-progress') === String(steps)) continue;
        word.classList.add('pitch-game-cup');
        word.setAttribute('data-cup', state);
        word.setAttribute('data-progress', String(steps));
        // Keep the original label position and text node structure.
        const text = word.matches('text,tspan') ? word : word.querySelector('text,tspan') ?? word;
        const leaf = text.classList.contains('pitch-game-label') ? text : text.querySelector('.pitch-game-label') ?? text.querySelector('tspan') ?? text;
        leaf.classList.add('pitch-game-label');
        const cup = state === 'won' ? '💥' : '🍷';
        if (leaf.namespaceURI === 'http://www.w3.org/2000/svg' && leaf.matches('text,tspan')) {
          const segment = (value: string, color?: string) => {
            const tspan = document.createElementNS('http://www.w3.org/2000/svg', 'tspan');
            tspan.textContent = value;
            if (color) tspan.setAttribute('fill', color);
            return tspan;
          };
          leaf.replaceChildren(segment(cup + ' '), segment('▰'.repeat(steps), '#0b7a46'), segment('▱'.repeat(CUP_STEPS - steps), '#718078'));
        } else leaf.textContent = cup + ' ' + '▰'.repeat(steps) + '▱'.repeat(CUP_STEPS - steps);
      }
    }
  }

  /** Gives the playback timeline used to move the score in flow layout. */
  setTimeline(timeline: PlaybackTimeline): void {
    this.timeline = timeline;
    this.buildTrack();
  }

  /** Measures where each drawn note and measure sits on the line. */
  private buildTrack(): void {
    this.lastOffset = Number.NaN;
    this.baseOffset = Number.NaN;
    this.track = { times: [], xs: [], slopes: [] };
    this.page = this.container.querySelector<HTMLElement>('svg')?.parentElement ?? null;
    this.boxWidth = this.container.clientWidth;
    const svg = this.container.querySelector('svg');
    if (this.layout !== 'flow' || !this.osmd || !this.timeline || !svg) return;
    const origin = svg.getBoundingClientRect().left;
    const eventX = new Map<string, number>();
    for (const [id, els] of this.map.elements) {
      let x = Number.POSITIVE_INFINITY;
      for (const el of els) {
        const head = noteHead(el);
        const box = head.getBoundingClientRect();
        if (box.width === 0 && box.height === 0) continue;
        x = Math.min(x, box.left + box.width / 2 - origin);
      }
      if (Number.isFinite(x)) eventX.set(id, x);
    }
    const scale = UNIT_IN_PIXELS * this.osmd.zoom;
    const spans = new Map<number, MeasureSpan>();
    for (const row of this.osmd.GraphicSheet.MeasureList) {
      const measure = row.find((m) => m);
      if (!measure) continue;
      const box = measure.PositionAndShape;
      const start = box.AbsolutePosition.x * scale;
      spans.set(measure.parentSourceMeasure.measureListIndex, { start, end: start + box.Size.width * scale });
    }
    this.track = buildFlowTrack(this.timeline, eventX, spans);
  }

  /**
   * Flow layout: slides the drawing so the score position for this playback
   * time sits under the playhead (a fraction of the visible width from the
   * left). Cheap enough for every animation frame: one CSS transform.
   */
  setFlowPosition(ms: number, rate = 0, playheadFraction = 0.3): void {
    if (this.layout !== 'flow' || this.track.times.length === 0 || !this.page) return;
    // rate: score milliseconds per real millisecond (the tempo factor) while
    // playing, 0 when paused. Playing, a closed-loop follower moves the score
    // smoothly onto the reference; paused, it sits exactly on it.
    const now = performance.now();
    const dt = this.lastFrameAt ? (now - this.lastFrameAt) / 1000 : 0;
    this.lastFrameAt = now;
    const xr = flowX(this.track, ms);
    const speed = flowSpeed(this.track, ms); // px per score ms
    let x = xr;
    if (rate > 0) x = this.follower.step(xr, speed * rate * 1000, dt);
    // Paused, it sits on the reference, keeping the speed the score moves at
    // on screen (a drag or a slide), so playing on from there does not slow.
    else this.follower.reset(xr, dt > 0 && dt < 0.1 && Number.isFinite(this.lastXr) ? (xr - this.lastXr) / dt : 0);
    this.lastXr = xr;
    this.trackingError.px = x - xr;
    this.trackingError.ms = speed > 0 ? (x - xr) / speed : 0;
    // Notes already played look lighter through a fixed veil left of the
    // playhead (CSS), so nothing in the drawing changes per frame but this.
    this.baseOffset = Math.round((this.boxWidth * playheadFraction - x) * 4) / 4;
    this.applyOffset();
  }

  private applyOffset(): void {
    if (!this.page || !Number.isFinite(this.baseOffset)) return;
    const offset = this.baseOffset;
    if (offset === this.lastOffset) return;
    this.lastOffset = offset;
    this.page.style.transform = `translate3d(${offset}px, 0, 0)`;
  }

  /** Whether the score slides sideways (flow layout), so a drag can move it. */
  get canDrag(): boolean {
    return this.layout === 'flow' && this.track.times.length > 0 && !!this.page;
  }

  /**
   * The playback time that a drag of dx pixels brings under the playhead,
   * from time ms: dragging the score left (dx < 0) goes forward.
   */
  timeAfterDrag(ms: number, dx: number): number {
    if (!this.canDrag) return ms;
    return flowTimeAt(this.track, flowX(this.track, ms) - dx);
  }

  /** The drag (px) that takes the playhead from time fromMs to time toMs. */
  dragBetween(fromMs: number, toMs: number): number {
    if (!this.canDrag) return 0;
    return flowX(this.track, fromMs) - flowX(this.track, toMs);
  }

  get renderMap(): RenderMap<Element> {
    return this.map;
  }

  /** The event drawn at (or containing) a DOM node, e.g. the target of a tap. */
  eventAt(node: EventTarget | null): string | undefined {
    let el = node instanceof Element ? node : null;
    while (el && el !== this.container) {
      const id = this.owners.get(el);
      if (id) return id;
      el = el.parentElement;
    }
    return undefined;
  }

  /** A real glyph hit wins. A pointer near a notehead can also select it,
   * with larger tolerance for fingers than mouse clicks. Keyboard-generated
   * clicks keep exact-target behavior (no arbitrary coordinate fallback). */
  eventAtTap(event: MouseEvent, originalPointerType = ''): string | undefined {
    const exact = this.eventAt(event.target);
    if (exact || event.detail === 0) return exact;
    const pointerType = originalPointerType || (event as PointerEvent).pointerType || '';
    const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    const box = this.container.getBoundingClientRect();
    // Clip against both the scrolling sheet and the browser viewport.
    const left = Math.max(0, box.left), right = Math.min(window.innerWidth, box.right);
    const top = Math.max(0, box.top), bottom = Math.min(window.innerHeight, box.bottom);
    return this.hits?.nearest(event.clientX, event.clientY,
      { left, right, top, bottom, width: right - left, height: bottom - top },
      tapRadius(pointerType, coarse), this.emphasizedParts);
  }

  /** Marks exactly these events as sounding. */
  highlight(eventIds: Iterable<string>): void {
    const next = new Set(eventIds);
    for (const id of this.active) if (!next.has(id)) this.setClass(id, ACTIVE_CLASS, false);
    for (const id of next) if (!this.active.has(id)) this.setClass(id, ACTIVE_CLASS, true);
    this.active = next;
  }

  /**
   * Draws only this part's staff (individual-part view), or every part for
   * null. Re-renders the score, so call it only when the choice changes.
   */
  showOnlyPart(parts: string | string[] | null): void {
    this.onlyParts = toPartSet(parts);
    if (this.applyPartVisibility()) this.render();
  }

  /** Sets OSMD instrument visibility from onlyParts; true if anything changed. */
  private applyPartVisibility(): boolean {
    if (!this.osmd || !this.score) return false;
    const only = this.onlyParts;
    const parts = this.score.parts;
    let changed = false;
    this.osmd.Sheet.Instruments.forEach((instrument, i) => {
      const id = parts[i]?.id;
      const visible = only === null || (id !== undefined && only.has(id));
      if (instrument.Visible !== visible) {
        instrument.Visible = visible;
        changed = true;
      }
    });
    return changed;
  }

  /**
   * The singer's own parts: when the staves are taller than the score box,
   * it scrolls up or down, smoothly, to keep these staves in view.
   */
  followParts(parts: string | string[] | null): void {
    this.focusParts = toPartSet(parts);
    this.revealFocus();
  }

  private revealFocus(): void {
    const box = this.container;
    if (this.layout !== 'flow' || !this.score || !this.focusParts) return;
    if (box.scrollHeight <= box.clientHeight + 2) return;
    const origin = box.getBoundingClientRect().top - box.scrollTop;
    let top = Number.POSITIVE_INFINITY;
    let bottom = Number.NEGATIVE_INFINITY;
    let seen = 0;
    for (const event of this.score.events) {
      if (!this.focusParts.has(event.partId)) continue;
      const els = [...(this.map.elements.get(event.id) ?? []), ...(this.map.lyrics.get(event.id) ?? [])];
      for (const el of els) {
        const r = el.getBoundingClientRect();
        if (r.height === 0) continue;
        top = Math.min(top, r.top - origin);
        bottom = Math.max(bottom, r.bottom - origin);
      }
      if (++seen > 400) break; // enough to know where the staves are
    }
    if (!Number.isFinite(top)) return;
    const room = box.clientHeight;
    const span = bottom - top;
    // Centre the staves when they fit; otherwise show them from their top.
    const wanted = span <= room - 16 ? top + span / 2 - room / 2 : top - 8;
    const next = Math.max(0, Math.min(box.scrollHeight - room, Math.round(wanted)));
    if (Math.abs(next - box.scrollTop) > 2) box.scrollTo({ top: next, behavior: 'smooth' });
  }

  /** Dims every part except the given ones; null (or none) shows all parts equally. */
  emphasizePart(parts: string | string[] | null): void {
    this.emphasizedParts = toPartSet(parts);
    this.applyEmphasis();
  }

  /**
   * Scrolls the scroller (only that element, never the page) so every
   * highlighted glyph is in the part of it the singer can see: inside the
   * window and above the fixed bar of height bottomInset.
   */
  revealActive(scroller: HTMLElement = this.container, bottomInset = 0): void {
    if (this.layout === 'flow') return; // the line moves under the playhead instead
    const boxes: DOMRect[] = [];
    for (const id of this.active) for (const el of this.map.elements.get(id) ?? []) boxes.push(el.getBoundingClientRect());
    const active = unionBox(boxes);
    if (!active) return;
    const visible = visibleArea(scroller.getBoundingClientRect(), window.innerHeight, bottomInset);
    const next = revealOffsets(active, visible, { top: scroller.scrollTop, left: scroller.scrollLeft });
    if (Math.abs(next.top - scroller.scrollTop) > 1 || Math.abs(next.left - scroller.scrollLeft) > 1) {
      scroller.scrollTo({ ...next, behavior: 'smooth' });
    }
  }

  /** Tints the notes of measures from..to (the repeated passage); null clears. */
  markMeasures(range: { from: number; to: number } | null): void {
    this.loopMarks = range;
    this.applyLoopMarks();
  }

  private applyLoopMarks(): void {
    if (!this.score) return;
    const r = this.loopMarks;
    for (const event of this.score.events) {
      this.setClass(event.id, LOOP_CLASS, r !== null && event.measureIndex >= r.from && event.measureIndex <= r.to);
    }
  }

  private applyEmphasis(): void {
    if (!this.score) return;
    for (const event of this.score.events) {
      this.setClass(event.id, DIMMED_CLASS, this.emphasizedParts !== null && !this.emphasizedParts.has(event.partId));
    }
  }

  private setClass(eventId: string, cls: string, on: boolean): void {
    for (const el of this.map.elements.get(eventId) ?? []) el.classList.toggle(cls, on);
    for (const el of this.map.lyrics.get(eventId) ?? []) el.classList.toggle(cls, on);
  }
}
