import { defineConfig } from 'vitest/config';

// `base: './'` keeps the production build portable for static hosting / GitHub Pages sub-paths.
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 900,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Several tests simulate whole matches; CI runners are slower than a laptop.
    testTimeout: 30000,
  },
});
