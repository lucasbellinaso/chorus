import { defineConfig } from 'vitest/config';

// Relative base so the build works under https://<user>.github.io/chorus/
// and from any other static folder.
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    target: 'es2022',
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
