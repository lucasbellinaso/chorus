// @vitest-environment jsdom
// OSMD runs here in jsdom with fake text metrics: this checks the link
// between events and drawn glyphs, not the visual layout.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseMusicXml } from '../src/import';
import { collectGlyphs } from '../src/notation/osmd-view';
import { withNoteNames } from '../src/notation/note-names';
import { buildRenderMap, type GlyphInfo } from '../src/notation/render-map';
import { scoreXml } from './helpers';

beforeAll(() => {
  const proto = window.HTMLCanvasElement.prototype as unknown as Record<string, unknown>;
  proto.getContext = () =>
    new Proxy(
      { measureText: (t: string) => ({ width: String(t).length * 6 }), createLinearGradient: () => ({ addColorStop() {} }) },
      { get: (target, key) => (key in target ? target[key as keyof typeof target] : () => undefined) },
    );
  proto.toDataURL = () => 'data:image/png;base64,';
  (window.SVGElement.prototype as unknown as { getBBox: () => DOMRect }).getBBox = function (this: Element) {
    return { x: 0, y: 0, width: (this.textContent ?? '').length * 6, height: 10 } as DOMRect;
  };
});

async function renderWithOsmd(xml: string) {
  const { OpenSheetMusicDisplay, Pitch } = await import('opensheetmusicdisplay');
  const container = document.createElement('div');
  Object.defineProperty(container, 'offsetWidth', { value: 800 });
  document.body.append(container);
  const osmd = new OpenSheetMusicDisplay(container, { backend: 'svg', autoResize: false, drawTitle: false });
  await osmd.load(xml);
  osmd.render();
  return collectGlyphs(osmd, Pitch.OctaveXmlDifference);
}

describe('render map with OpenSheetMusicDisplay', () => {
  it('links every event of the Stage 0 fixture to its own glyph (acceptance test 6)', async () => {
    const xml = readFileSync('tests/fixtures/satb-synthetic.musicxml', 'utf8');
    const score = parseMusicXml(xml);
    const glyphs = await renderWithOsmd(xml);
    const map = buildRenderMap(score, glyphs);
    expect(map.unmatched).toBe(0);
    expect([...map.elements.keys()].sort()).toEqual(score.events.map((e) => e.id).sort());
    const owners = new Map<Element, string>();
    for (const [id, els] of map.elements) {
      expect(els).toHaveLength(1);
      for (const el of els) {
        expect(owners.has(el), `glyph shared by ${owners.get(el)} and ${id}`).toBe(false);
        owners.set(el, id);
      }
    }
  });

  it('maps added note names as highlighted lyric glyphs without changing event IDs', async () => {
    const xml = readFileSync('tests/fixtures/satb-synthetic.musicxml', 'utf8');
    const score = parseMusicXml(xml);
    const decorated = withNoteNames(xml, score, 'pt');
    const map = buildRenderMap(score, await renderWithOsmd(decorated));
    expect(map.unmatched).toBe(0);
    expect([...map.elements.keys()].sort()).toEqual(score.events.map((e) => e.id).sort());
    const names = [...map.lyrics.values()].flat().map((el) => el.textContent);
    expect(names.some((name) => name?.includes('Dó'))).toBe(true);
  });

  it('links every note of a choir with violin and a two-staff piano', async () => {
    const xml = readFileSync('tests/fixtures/satb-piano-violin.musicxml', 'utf8');
    const score = parseMusicXml(xml);
    const map = buildRenderMap(score, await renderWithOsmd(xml));
    expect(map.unmatched).toBe(0);
    expect([...map.elements.keys()].sort()).toEqual(score.events.map((e) => e.id).sort());
  });

  it('maps both noteheads of a chord and two voices on one staff', async () => {
    const note = (step: string, octave: number, dur: number, extra = '') =>
      `<note><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>${dur}</duration>${extra}</note>`;
    const measures = `<measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>${note('C', 5, 2, '<voice>1</voice><type>half</type>')}${note('E', 5, 2, '<chord/><voice>1</voice><type>half</type>')}${note('D', 5, 2, '<voice>1</voice><type>half</type>')}<backup><duration>4</duration></backup>${note('G', 4, 4, '<voice>2</voice><type>whole</type>')}</measure>`;
    const xml = scoreXml([{ id: 'P1', name: 'Soprano', measures }]);
    const score = parseMusicXml(xml);
    const map = buildRenderMap(score, await renderWithOsmd(xml));
    expect(map.unmatched).toBe(0);
    expect(map.elements.get('P1-m0-v1-e1')).toHaveLength(2); // C5 + E5 chord
    expect(map.elements.get('P1-m0-v1-e2')).toHaveLength(1);
    expect(map.elements.get('P1-m0-v2-e1')).toHaveLength(1);
  });
});

describe('render map matching rules', () => {
  it('tells apart two voices singing the same note at the same time', () => {
    const note = (step: string, dur: number, voice: number) =>
      `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>${dur}</duration><voice>${voice}</voice></note>`;
    const measures = `<measure number="1"><attributes><divisions>1</divisions></attributes>${note('A', 4, 1)}<backup><duration>4</duration></backup>${note('A', 4, 2)}</measure>`;
    const score = parseMusicXml(scoreXml([{ id: 'P1', name: 'S', measures }]));
    const glyph = (voice: number, element: string): GlyphInfo<string> => ({ partIndex: 0, measureIndex: 0, onset: 0, voice, isRest: false, step: 'A', octave: 4, element });
    const map = buildRenderMap(score, [glyph(2, 'second'), glyph(1, 'first')]);
    expect(map.elements.get('P1-m0-v1-e1')).toEqual(['first']);
    expect(map.elements.get('P1-m0-v2-e1')).toEqual(['second']);
    expect(buildRenderMap(score, [{ ...glyph(1, 'x'), step: 'B' }]).unmatched).toBe(1);
  });
});

describe('individual-part view', () => {
  it('keeps an exact glyph tap even without pointer coordinates', async () => {
    const { NotationView } = await import('../src/notation/osmd-view');
    const xml = readFileSync('tests/fixtures/satb-synthetic.musicxml', 'utf8');
    const container = document.createElement('div');
    Object.defineProperty(container, 'offsetWidth', { value: 800 });
    document.body.append(container);
    const view = new NotationView(container);
    await view.load(xml, parseMusicXml(xml));
    const [id, glyphs] = [...view.renderMap.elements][0]!;
    let resolved: string | undefined;
    container.addEventListener('click', event => { resolved = view.eventAtTap(event); });
    glyphs[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    expect(resolved).toBe(id);
  });

  it('draws only the chosen voice and links every one of its notes', async () => {
    const { NotationView } = await import('../src/notation/osmd-view');
    const xml = readFileSync('tests/fixtures/satb-synthetic.musicxml', 'utf8');
    const score = parseMusicXml(xml);
    const container = document.createElement('div');
    Object.defineProperty(container, 'offsetWidth', { value: 800 });
    document.body.append(container);
    const view = new NotationView(container);
    await view.load(xml, score);
    const all = view.renderMap.elements.size;
    view.showOnlyPart('PT');
    const tenor = score.events.filter((e) => e.partId === 'PT').map((e) => e.id).sort();
    expect([...view.renderMap.elements.keys()].sort()).toEqual(tenor);
    view.showOnlyPart(['PS', 'PB']);
    const outer = score.events.filter((e) => e.partId === 'PS' || e.partId === 'PB').map((e) => e.id).sort();
    expect([...view.renderMap.elements.keys()].sort()).toEqual(outer);
    view.showOnlyPart(null);
    expect(view.renderMap.elements.size).toBe(all);
  });
});

it('renders ten glass progress labels with note names and updates/reset/breaks a glass without reflow', async () => {
  const { NotationView } = await import('../src/notation/osmd-view');
  const { PitchGame } = await import('../src/tuner/pitch-game');
  const { buildTimeline } = await import('../src/timeline/timeline');
  const xml = readFileSync('public/scores/exercise-pitch-game.musicxml', 'utf8');
  const score = parseMusicXml(xml);
  const timeline = buildTimeline(score);
  const game = new PitchGame(timeline.notes);
  const container = document.createElement('div');
  Object.defineProperty(container, 'offsetWidth', { value: 800 });
  document.body.append(container);
  const view = new NotationView(container);
  await view.load(xml, score, 'flow', timeline, 'pt', game);
  const cups = () => [...container.querySelectorAll('.pitch-game-cup')];
  expect(cups()).toHaveLength(10);
  const first = cups()[0]!;
  expect(first.getAttribute('data-progress')).toBe('0');
  expect(container.textContent).toContain('Dó');
  game.begin();
  const id = timeline.notes[0]!.eventId;
  for (let ms = 1200; ms <= 2250; ms += 50) game.sample(ms, id, true);
  view.setGameCups(game);
  expect(first.getAttribute('data-progress')).toBe('5');
  expect(first.textContent).toContain('▰▰▰▰▰');
  game.sample(2300, id, false);
  view.setGameCups(game);
  expect(first.getAttribute('data-progress')).toBe('0');
  expect(cups()[0]).toBe(first);
  game.begin();
  for (let ms = 1200; ms <= 3250; ms += 50) game.sample(ms, id, true);
  view.setGameCups(game);
  expect(first.textContent).toContain('💥');
  expect(first.getAttribute('data-cup')).toBe('won');
  view.render();
  expect(cups()).toHaveLength(10);
  expect(cups()[0]?.textContent).toContain('💥');
  game.reset();
  view.setGameCups(game);
  expect(cups()[0]?.textContent).toContain('🍷');
});
