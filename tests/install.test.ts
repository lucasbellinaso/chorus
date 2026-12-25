import { describe, expect, it } from 'vitest';
import { INSTALL_SNOOZE_DAYS, installSnoozed, isInstalled, snoozeInstall } from '../src/ui/install';

const day = 24 * 60 * 60 * 1000;
const memory = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
};
const win = (mode: string, standalone?: boolean) =>
  ({ matchMedia: (q: string) => ({ matches: q.includes(mode) }), navigator: { standalone } }) as unknown as Window;

describe('install invitation', () => {
  it('waits two weeks after "Agora não"', () => {
    const storage = memory();
    expect(installSnoozed(1000 * day, storage)).toBe(false);
    snoozeInstall(1000 * day, storage);
    expect(installSnoozed(1001 * day, storage)).toBe(true);
    expect(installSnoozed((1000 + INSTALL_SNOOZE_DAYS) * day + 1, storage)).toBe(false);
  });

  it('knows when Chorus already runs as an installed app', () => {
    expect(isInstalled(win('standalone'))).toBe(true);
    expect(isInstalled(win('browser', true))).toBe(true); // iPhone home screen
    expect(isInstalled(win('browser'))).toBe(false);
  });
});
