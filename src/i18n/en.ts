// English strings. This file defines the set of message keys; pt.ts and es.ts
// must provide exactly the same keys (checked by the type system and tests).
export const en = {
  'app.title': 'Chorus',
  'app.tagline': 'Read. Listen. Sing.',
  'app.language': 'Language',
  'app.status.preview': 'Early preview: features are still being built.',
  'app.footer.license': 'Free software under the GNU GPL v3. Scores may have their own licenses.',
} as const;

export type MessageKey = keyof typeof en;
export type Messages = Record<MessageKey, string>;
