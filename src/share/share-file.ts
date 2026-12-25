// A small web page to send as a document (WhatsApp and the like) when a
// score is too long for a link in a message. Opening it in a browser shows
// the title and a large "Abrir no Chorus" button, an ordinary link to the
// Chorus page with the whole score after "#"; with scripts allowed it goes
// there by itself. The same file can be opened in Chorus with "Abrir
// partitura", which reads the score from that link.

export interface ShareFileText {
  open: string;
  intro: string;
  hint: string;
}

export interface ShareFile {
  link: string;
  title: string;
  composer: string;
  parts: string[];
  lang: string;
  text: ShareFileText;
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The page, self-contained: no script, font or picture from elsewhere. */
export function buildShareFile(file: ShareFile): string {
  const title = file.title.trim() || 'Chorus';
  const href = escapeHtml(file.link);
  return `<!DOCTYPE html>
<html lang="${escapeHtml(file.lang || 'pt')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Chorus">
<title>${escapeHtml(title)} · Chorus</title>
<style>
body{margin:0;font:18px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#17202a;background:#f4f6f8}
main{max-width:520px;margin:0 auto;padding:32px 20px}
h1{font-size:1.6rem;margin:0 0 4px}
.composer{color:#55606b;margin:0 0 12px}
.parts{margin:0 0 24px}
a.open{display:block;text-align:center;padding:18px 16px;border-radius:14px;background:#0b7a46;color:#fff;font-size:1.25rem;font-weight:700;text-decoration:none}
.hint{color:#55606b;font-size:1rem;margin-top:20px}
</style>
</head>
<body>
<main>
<h1>${escapeHtml(title)}</h1>
${file.composer.trim() ? `<p class="composer">${escapeHtml(file.composer.trim())}</p>\n` : ''}${file.parts.length ? `<p class="parts">${escapeHtml(file.parts.join(' · '))}</p>\n` : ''}<p>${escapeHtml(file.text.intro)}</p>
<a class="open" id="chorus-open" href="${href}">${escapeHtml(file.text.open)}</a>
<p class="hint">${escapeHtml(file.text.hint)}</p>
</main>
<script>setTimeout(function(){location.replace(document.getElementById('chorus-open').href)},600)</script>
</body>
</html>
`;
}

/** The score part of the link in a page made by buildShareFile, if any. */
export function scoreFromShareFile(html: string): string | null {
  const match = /id="chorus-open"\s+href="[^"#]*#(s[123]\.[^"]+)"/.exec(html);
  return match?.[1] ? match[1].replace(/&amp;/g, '&') : null;
}

/** True when a file looks like a Chorus share page. */
export function isShareFile(bytes: Uint8Array, fileName = ''): boolean {
  if (/\.html?$/i.test(fileName)) return true;
  const head = new TextDecoder().decode(bytes.subarray(0, 200)).trimStart().toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html');
}

/** A file name for the page: "Baba Yetu - Chorus.html". */
export function shareFileName(title: string): string {
  const clean = title.trim().replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  return `${clean || 'Partitura'} - Chorus.html`;
}
