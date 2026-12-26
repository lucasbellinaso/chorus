import { describe, expect, it } from 'vitest';
import { QR_MAX_MODULES, QR_MIN_MODULE_MM, QR_BOX_MM, QR_QUIET_MODULES, buildQrSheet, darkRuns, fitsOneCode, qrFileName, qrModules } from '../src/share/qr-sheet';

const link = (n: number) => `https://lucasbellinaso.github.io/chorus/#s4.${'Ab9+/'.repeat(Math.ceil(n / 5)).slice(0, n)}`;

describe('QR code sheet', () => {
  it('prints modules of at least 1 mm, quiet zone included', () => {
    expect(QR_MAX_MODULES).toBe(152);
    expect(QR_BOX_MM / (QR_MAX_MODULES + 2 * QR_QUIET_MODULES)).toBeGreaterThanOrEqual(QR_MIN_MODULE_MM);
  });

  it('fits a voice in one code and splits a long piece', () => {
    expect(fitsOneCode(link(900))).toBe(true);
    expect(fitsOneCode(link(1900))).toBe(true); // with error correction L
    expect(fitsOneCode(link(2500))).toBe(false);
    expect(fitsOneCode(link(5000))).toBe(false);
  });

  it('draws the dark modules as horizontal runs, covering exactly the dark ones', () => {
    const modules = qrModules(link(300));
    const covered = modules.map((line) => line.map(() => false));
    for (const run of darkRuns(modules)) for (let c = run.col; c < run.col + run.length; c++) covered[run.row]![c] = true;
    expect(covered).toEqual(modules);
  });

  it('makes one A4 page per code', async () => {
    const blob = buildQrSheet({ title: 'Ave Verum Corpus', composer: 'William Byrd', pages: [{ heading: 'Parte 1 de 2: Soprano', link: link(900) }, { heading: 'Parte 2 de 2: Baixo', link: link(900) }], caption: 'Aponte a câmera do celular', joinHint: 'Leia os 2 QR codes', site: 'lucasbellinaso.github.io/chorus' });
    const text = new TextDecoder('latin1').decode(new Uint8Array(await blob.arrayBuffer()));
    expect((text.match(/\/Type \/Page\b/g) ?? []).length).toBe(2);
    expect(qrFileName('Ave Verum: Corpus', 'QR code')).toBe('Ave Verum_ Corpus - QR code.pdf');
  });
});
