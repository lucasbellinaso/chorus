// OpenSheetMusicDisplay adapter. Renders MusicXML to SVG, describes every
// drawn note and rest for the render map, and highlights sounding events by
// toggling a CSS class on their SVG groups (no re-render while playing).
// OSMD is imported on demand so the page shell loads first.
import type { Score } from '../model/score';
import { buildRenderMap, type GlyphInfo, type RenderMap } from './render-map';
import { revealOffsets, unionBox, visibleArea } from './reveal';

type OsmdModule = typeof import('opensheetmusicdisplay');
type Osmd = InstanceType<OsmdModule['OpenSheetMusicDisplay']>;

const ACTIVE_CLASS = 'chorus-active';
const DIMMED_CLASS = 'chorus-dimmed';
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

export class NotationView {
  private osmd: Osmd | undefined;
  private score: Score | undefined;
  private map: RenderMap<Element> = { elements: new Map(), unmatched: 0 };
  private owners = new Map<Element, string>();
  private active = new Set<string>();
  private emphasizedPart: string | null = null;
  private resizeObserver: ResizeObserver | undefined;
  private lastWidth = 0;
  private renderTimer = 0;
  private octaveXmlDifference = 3;

  constructor(private readonly container: HTMLElement) {}

  async load(xml: string, score: Score): Promise<void> {
    const { OpenSheetMusicDisplay, Pitch } = await loadOsmd();
    this.octaveXmlDifference = Pitch.OctaveXmlDifference;
    this.score = score;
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
    await this.osmd.load(xml);
    this.render();
    if (!this.resizeObserver && typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        const width = this.container.clientWidth;
        if (Math.abs(width - this.lastWidth) < 8) return;
        window.clearTimeout(this.renderTimer);
        this.renderTimer = window.setTimeout(() => this.render(), 150);
      });
      this.resizeObserver.observe(this.container);
    }
  }

  /** Draws the score at the container's current width and rebuilds the render map. */
  render(): void {
    if (!this.osmd || !this.score) return;
    this.lastWidth = this.container.clientWidth;
    this.osmd.render();
    this.map = buildRenderMap(this.score, collectGlyphs(this.osmd, this.octaveXmlDifference));
    this.owners = new Map();
    for (const [id, els] of this.map.elements) for (const el of els) this.owners.set(el, id);
    const previous = this.active;
    this.active = new Set();
    this.highlight(previous);
    this.applyEmphasis();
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
  showOnlyPart(partId: string | null): void {
    if (!this.osmd || !this.score) return;
    const index = partId === null ? -1 : this.score.parts.findIndex((p) => p.id === partId);
    const instruments = this.osmd.Sheet.Instruments;
    let changed = false;
    instruments.forEach((instrument, i) => {
      const visible = index < 0 || i === index;
      if (instrument.Visible !== visible) {
        instrument.Visible = visible;
        changed = true;
      }
    });
    if (changed) this.render();
  }

  /** Dims every part except partId; null shows all parts equally. */
  emphasizePart(partId: string | null): void {
    this.emphasizedPart = partId;
    this.applyEmphasis();
  }

  /**
   * Scrolls the scroller (only that element, never the page) so every
   * highlighted glyph is in the part of it the singer can see: inside the
   * window and above the fixed bar of height bottomInset.
   */
  revealActive(scroller: HTMLElement = this.container, bottomInset = 0): void {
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

  private applyEmphasis(): void {
    if (!this.score) return;
    for (const event of this.score.events) {
      this.setClass(event.id, DIMMED_CLASS, this.emphasizedPart !== null && event.partId !== this.emphasizedPart);
    }
  }

  private setClass(eventId: string, cls: string, on: boolean): void {
    for (const el of this.map.elements.get(eventId) ?? []) el.classList.toggle(cls, on);
  }
}
