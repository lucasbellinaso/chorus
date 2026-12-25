// "Minhas músicas": the scores a singer opened, kept on this device only
// (IndexedDB), so they open again with one tap instead of finding the link
// in a chat. Every score opened is recorded for the last-used list at the
// top of the menu; the full list shows those the singer chose to save.
// Nothing is sent anywhere.

/** One saved score, with the singer's choices for it. */
export interface SavedSong {
  /** See songId(): the same piece sent again replaces its entry. */
  id: string;
  title: string;
  composer: string;
  /** The MusicXML as opened (a shared link's is already transposed). */
  xml: string;
  /** Chosen voices (part ids) and what they do. */
  voices: string[];
  mode: 'none' | 'highlight' | 'only';
  /** Half tones the singer moved it after opening. */
  transpose: number;
  /** Milliseconds since 1970, for the order of the list. */
  lastUsed: number;
  /** The singer chose to keep it in Minhas músicas. */
  saved: boolean;
  /** Per instrument: volume, whether it plays and whether it is drawn. */
  instruments?: Record<string, { gain?: number; play?: boolean; show?: boolean }>;
  /** For a score from links with only some parts: the piece and the parts here. */
  piece?: { id: string; total: number; parts: number[] };
}

/** Where songs are kept: IndexedDB in the app, a Map in tests. */
export interface SongStore {
  all(): Promise<SavedSong[]>;
  get(id: string): Promise<SavedSong | undefined>;
  put(song: SavedSong): Promise<void>;
  delete(id: string): Promise<void>;
}

/** Saved songs kept at most; the least recently used go first. */
export const MAX_SONGS = 50;
/** Songs opened but not saved, kept for the last-used list. */
export const MAX_UNSAVED = 5;

const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** FNV-1a, enough to tell untitled scores apart. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Key of a song: its title and composer, so a corrected version of the same
 * piece (a new link from the conductor) replaces the old entry; an untitled
 * score is keyed by its content.
 */
export function songId(title: string, composer: string, xml: string): string {
  const name = normalize(title);
  return name ? `t:${name}|${normalize(composer)}` : `x:${hash(xml)}`;
}

/** Most recently used first. */
export function sortSongs(songs: SavedSong[]): SavedSong[] {
  return songs.slice().sort((a, b) => b.lastUsed - a.lastUsed);
}

export class Library {
  constructor(private readonly store: SongStore) {}

  /** Every song recorded, saved or not, most recently used first. */
  async recent(): Promise<SavedSong[]> {
    return sortSongs(await this.store.all());
  }

  /** The songs the singer saved, most recently used first. */
  async list(): Promise<SavedSong[]> {
    return (await this.recent()).filter((song) => song.saved);
  }

  async get(id: string): Promise<SavedSong | undefined> {
    return this.store.get(id);
  }

  /**
   * Records a score that was just opened; it stays saved if it was. A new
   * version of a known piece keeps the singer's voices; its own
   * transposition starts at 0.
   */
  async remember(entry: { title: string; composer: string; xml: string; piece?: SavedSong['piece'] }, now = Date.now()): Promise<SavedSong> {
    const id = songId(entry.title, entry.composer, entry.xml);
    const old = await this.store.get(id);
    const sameScore = old?.xml === entry.xml;
    const song: SavedSong = {
      id,
      title: entry.title,
      composer: entry.composer,
      xml: entry.xml,
      voices: old?.voices ?? [],
      ...(old?.instruments ? { instruments: old.instruments } : {}),
      mode: old?.mode ?? 'none',
      transpose: sameScore ? (old?.transpose ?? 0) : 0,
      lastUsed: now,
      saved: old?.saved ?? false,
      ...(entry.piece ? { piece: entry.piece } : {}),
    };
    await this.store.put(song);
    await this.trim();
    return song;
  }

  /** Records the singer's choices for a song, or saves it. */
  async update(id: string, choices: Partial<Pick<SavedSong, 'voices' | 'mode' | 'transpose' | 'saved' | 'instruments'>>, now = Date.now()): Promise<void> {
    const song = await this.store.get(id);
    if (!song) return;
    await this.store.put({ ...song, ...choices, lastUsed: now });
    if (choices.saved) await this.trim();
  }

  async delete(id: string): Promise<void> {
    await this.store.delete(id);
  }

  private async trim(): Promise<void> {
    const songs = await this.recent();
    const drop = [...songs.filter((s) => s.saved).slice(MAX_SONGS), ...songs.filter((s) => !s.saved).slice(MAX_UNSAVED)];
    for (const song of drop) await this.store.delete(song.id);
  }
}

/** Songs kept in memory, for tests and when the browser blocks storage. */
export class MemoryStore implements SongStore {
  private readonly songs = new Map<string, SavedSong>();
  async all(): Promise<SavedSong[]> {
    return [...this.songs.values()].map((s) => ({ ...s }));
  }
  async get(id: string): Promise<SavedSong | undefined> {
    const song = this.songs.get(id);
    return song ? { ...song } : undefined;
  }
  async put(song: SavedSong): Promise<void> {
    this.songs.set(song.id, { ...song });
  }
  async delete(id: string): Promise<void> {
    this.songs.delete(id);
  }
}

const DB_NAME = 'chorus';
const STORE = 'songs';

/** Songs in the browser's IndexedDB, shared by the installed app and the site. */
export class IndexedDbStore implements SongStore {
  private db: Promise<IDBDatabase> | undefined;

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return this.db;
  }

  private async run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const request = work(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  all(): Promise<SavedSong[]> {
    return this.run('readonly', (store) => store.getAll() as IDBRequest<SavedSong[]>);
  }
  get(id: string): Promise<SavedSong | undefined> {
    return this.run('readonly', (store) => store.get(id) as IDBRequest<SavedSong | undefined>);
  }
  async put(song: SavedSong): Promise<void> {
    await this.run('readwrite', (store) => store.put(song));
  }
  async delete(id: string): Promise<void> {
    await this.run('readwrite', (store) => store.delete(id));
  }
}

/** The device's library, or one in memory where IndexedDB is missing. */
export function deviceLibrary(): Library {
  return new Library(typeof indexedDB !== 'undefined' ? new IndexedDbStore() : new MemoryStore());
}
