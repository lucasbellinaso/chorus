// English strings. This file defines the set of message keys; pt.ts and es.ts
// must provide exactly the same keys (checked by the type system and tests).
export const en = {
  'app.title': 'Chorus',
  'app.tagline': 'Read. Listen. Sing.',
  'app.language': 'Language',
  'app.status.preview': 'Early preview: features are still being built.',
  'app.footer.license': 'Free software under the GNU GPL v3. Scores may have their own licenses.',
  'score.loading': 'Loading score…',
  'score.byline': '{composer}',
  'score.demoNotice': 'Demo score: original test material, not a real piece.',
  'player.play': 'Play',
  'player.pause': 'Pause',
  'player.stop': 'Back to start',
  'player.position': '{current} / {total}',
  'player.audioLoading': 'Starting audio…',
  'player.soundNote': 'Voices play as simple synthesized tones.',
  'mixer.title': 'Voices',
  'mixer.volume': 'Volume of {part}',
  'mixer.mute': 'Mute',
  'mixer.solo': 'Solo',
  'mixer.muteLabel': 'Mute {part}',
  'mixer.soloLabel': 'Play only {part}',
  'error.title': 'This score could not be opened.',
  'error.not-xml': 'The file is not valid XML.',
  'error.not-musicxml': 'The file is XML but not MusicXML.',
  'error.timewise-unsupported': 'This MusicXML uses the "timewise" layout, which is not supported yet. Export it again as standard (partwise) MusicXML.',
  'error.no-parts': 'The score has no parts.',
  'error.zip-invalid': 'The compressed file is damaged.',
  'error.zip-unsupported': 'This compressed file uses a format Chorus cannot read.',
  'error.mxl-no-score': 'No score was found inside the compressed file.',
  'error.unknown-format': 'Chorus does not recognize this file type. Use MusicXML (.musicxml, .xml or .mxl).',
  'error.network': 'The score could not be downloaded.',
  'error.audio': 'Audio could not start on this device.',
} as const;

export type MessageKey = keyof typeof en;
export type Messages = Record<MessageKey, string>;
