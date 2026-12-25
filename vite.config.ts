import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const unused = fileURLToPath(new URL('./src/vendor-stubs/unused.ts', import.meta.url));

// Relative base so the build works under https://<user>.github.io/chorus/
// and from any other static folder.
export default defineConfig({
  base: './',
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
