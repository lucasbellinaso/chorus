// Coordinates asynchronous loading of the shared playback engine. A
// reference is produced by Player.audition, not a separate oscillator.
import type { AuditionNote, Player } from './player';

type ReferencePlayer = Pick<Player, 'audition' | 'stopAudition'>;

export class ReferenceTone {
  private player: ReferencePlayer | undefined;
  private generation = 0;
  private active = false;

  constructor(private readonly changed: (playing: boolean, outputDelayMs: number) => void,
    private readonly failed: (error: unknown) => void = () => undefined) {}

  /** Invoke inside the tap after the shared audio context is unlocked. */
  play(note: AuditionNote, getPlayer: () => Promise<ReferencePlayer>): void {
    this.stop();
    const generation = this.generation;
    this.active = true;
    this.changed(true, 0);
    void (async () => {
      const player = await getPlayer();
      if (generation !== this.generation) return;
      this.player = player;
      await player.audition(note, latency => {
        if (generation !== this.generation) return;
        this.player = undefined;
        this.finish(latency);
      });
    })().catch(error => {
      if (generation !== this.generation) return;
      this.stop();
      this.failed(error);
    });
  }

  private finish(latency: number): void {
    if (!this.active) return;
    this.active = false;
    this.changed(false, latency);
  }

  stop(): void {
    ++this.generation;
    const player = this.player;
    this.player = undefined;
    const latency = player?.stopAudition() ?? 0;
    this.finish(latency);
  }

  close(): void { this.stop(); }
}
