// Copies the webmscore files the browser needs into public/vendor/webmscore,
// so they are served from the site itself (never from a CDN) and loaded only
// when someone opens a .mscz file. Runs before `npm run dev` and `npm run build`.
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = dirname(require.resolve('webmscore/package.json'));
const target = join(root, 'public', 'vendor', 'webmscore');
const files = ['webmscore.mjs', 'webmscore.lib.wasm', 'webmscore.lib.data', 'webmscore.lib.mem.wasm', 'package.json'];

mkdirSync(target, { recursive: true });
for (const file of files) copyFileSync(join(source, file), join(target, file));
console.log(`webmscore: copied ${files.length} files to public/vendor/webmscore`);
