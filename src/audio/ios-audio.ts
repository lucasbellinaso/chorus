// iPhone and iPad: Web Audio is muted by the ring/silent switch, unlike
// music and videos, so singers heard nothing with the switch on silent.
// Two ways round it, both started inside the tap on Play:
// - navigator.audioSession.type = 'playback' (Safari 17 and later) asks for
//   the same treatment as music: it plays with the switch on silent;
// - on older systems, a short silent <audio> playing in a loop puts the
//   page's sound into that same "playback" mode while Chorus plays.

let silent: HTMLAudioElement | undefined;

/** iPhone, iPad, iPod (an iPad may say it is a Mac with a touch screen). */
export function isAppleTouch(nav: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> = navigator): boolean {
  return /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
}

/** A tenth of a second of silence as a WAV file (8 kHz, 8-bit, mono). */
export function silentWav(): Uint8Array {
  const samples = 800;
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, 'data');
  view.setUint32(40, samples, true);
  bytes.fill(128, 44); // 8-bit silence sits at the middle value
  return bytes;
}

/** Do not force a playback-only audio session while the tuner is capturing.
 * Only change the session on actual route transitions, not each Play. */
export function setCaptureAudioSession(duplex: boolean, nav = navigator as Navigator & { audioSession?: { type: string } }): void {
  try {
    const type = duplex ? 'play-and-record' : 'playback';
    if (nav.audioSession && nav.audioSession.type !== type) nav.audioSession.type = type;
  } catch {
    /* unsupported or not allowed here */
  }
}

/** Call inside the tap on Play, before anything is awaited. */
export function keepAudible(duplex = false): void {
  const nav = navigator as Navigator & { audioSession?: { type: string } };
  setCaptureAudioSession(duplex, nav);
  if (!isAppleTouch() || nav.audioSession) return;
  if (!silent) {
    silent = document.createElement('audio');
    silent.setAttribute('playsinline', '');
    silent.setAttribute('x-webkit-airplay', 'deny');
    silent.loop = true;
    silent.preload = 'auto';
    silent.src = URL.createObjectURL(new Blob([silentWav() as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }));
  }
  void silent.play().catch(() => undefined);
}

/** Stops the silent loop when Chorus stops playing. */
export function releaseAudible(): void {
  silent?.pause();
}
