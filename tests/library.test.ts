import { describe, expect, it } from 'vitest';
import { Library, MAX_SONGS, MAX_UNSAVED, MemoryStore, songId } from '../src/library/library';

const piece = (title: string, xml = `<x>${title}</x>`, composer = 'Mozart') => ({ title, composer, xml });

describe('Minhas músicas', () => {
  it('keys a piece by title and composer, ignoring case and accents', () => {
    expect(songId('Ave Verum Corpus', 'W. A. Mozart', '<a/>')).toBe(songId('ave verum  córpus', 'w a mozart', '<b/>'));
    expect(songId('Ave Verum', 'Mozart', '<a/>')).not.toBe(songId('Ave Verum', 'Byrd', '<a/>'));
  });

  it('keys an untitled score by its content', () => {
    expect(songId('', '', '<a/>')).not.toBe(songId('', '', '<b/>'));
    expect(songId('', '', '<a/>')).toBe(songId('  ', '', '<a/>'));
  });

  it('records every song opened, most recent first, and lists only the saved ones', async () => {
    const library = new Library(new MemoryStore());
    const a = await library.remember(piece('A'), 1);
    await library.remember(piece('B'), 2);
    await library.remember(piece('A'), 3);
    expect((await library.recent()).map((s) => s.title)).toEqual(['A', 'B']);
    expect(await library.list()).toEqual([]);
    await library.update(a.id, { saved: true }, 4);
    expect((await library.list()).map((s) => s.title)).toEqual(['A']);
    expect((await library.remember(piece('A'), 5)).saved).toBe(true);
  });

  it(`keeps at most ${MAX_UNSAVED} songs that were not saved`, async () => {
    const library = new Library(new MemoryStore());
    const kept = await library.remember(piece('Kept'), 0);
    await library.update(kept.id, { saved: true }, 0);
    for (let i = 1; i <= MAX_UNSAVED + 2; i++) await library.remember(piece(`Song ${i}`), i);
    const recent = await library.recent();
    expect(recent.filter((s) => !s.saved)).toHaveLength(MAX_UNSAVED);
    expect(recent.some((s) => s.title === 'Kept')).toBe(true);
  });

  it('replaces a piece sent again, keeping the voices and starting the key over', async () => {
    const library = new Library(new MemoryStore());
    const first = await library.remember(piece('Ave', '<v1/>'), 1);
    await library.update(first.id, { voices: ['T'], mode: 'highlight', transpose: 2 }, 2);
    const again = await library.remember(piece('Ave', '<v1/>'), 3);
    expect(again).toMatchObject({ voices: ['T'], mode: 'highlight', transpose: 2 });
    const newer = await library.remember(piece('Ave', '<v2/>'), 4);
    expect(newer).toMatchObject({ xml: '<v2/>', voices: ['T'], transpose: 0 });
    expect(await library.recent()).toHaveLength(1);
  });

  it('deletes a song', async () => {
    const library = new Library(new MemoryStore());
    const song = await library.remember(piece('A'), 1);
    await library.delete(song.id);
    expect(await library.recent()).toEqual([]);
  });

  it(`keeps at most ${MAX_SONGS} songs, dropping the oldest`, async () => {
    const library = new Library(new MemoryStore());
    for (let i = 0; i <= MAX_SONGS; i++) {
      const song = await library.remember(piece(`Song ${i}`), i);
      await library.update(song.id, { saved: true }, i);
    }
    const songs = await library.list();
    expect(songs).toHaveLength(MAX_SONGS);
    expect(songs.some((s) => s.title === 'Song 0')).toBe(false);
  });
});
