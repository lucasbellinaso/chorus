/** The parts of LZMA-JS that Chorus uses, called without a callback (synchronous). */
export declare const LZMA: {
  compress(data: string | number[] | Uint8Array, mode: number): number[];
  decompress(data: number[] | Uint8Array): string | number[];
};
