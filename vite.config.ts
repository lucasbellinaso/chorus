import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Shown in "Sobre o Chorus": the date and commit of the build.
function buildVersion(): string {
  try {
    return execSync('git log -1 --format=%cs·%h', { encoding: 'utf8' }).trim();
  } catch {
    return 'dev';
  }
}

const unused = fileURLToPath(new URL('./src/vendor-stubs/unused.ts', import.meta.url));

// Relative base so the build works under https://<user>.github.io/chorus/
// and from any other static folder.
export default defineConfig({
  base: './',
  define: { __CHORUS_VERSION__: JSON.stringify(buildVersion()) },
  // jsPDF's optional HTML/canvas helpers are never used: do not ship them.
  resolve: {
    alias: { html2canvas: unused, canvg: unused, dompurify: unused },
  },
  build: {
    outDir: 'dist',
    target: 'es2022',
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
