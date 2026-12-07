import { join } from 'node:path';
import { defineConfig } from 'vite';
import { readerFonts } from './plugins/fonts.js';
import { readerLibrary } from './plugins/library.js';

// The build must not need 'unsafe-inline' or data: in the CSP (ADR 0006, C7):
// no inlined assets, no modulepreload polyfill (an inline script), no source
// maps shipped (C10).
export default defineConfig({
  plugins: [
    readerLibrary({
      contentDir: join(import.meta.dirname, 'content'),
      fontsDir: join(import.meta.dirname, 'fonts'),
    }),
    readerFonts({ fontsDir: join(import.meta.dirname, 'fonts') }),
  ],
  resolve: {
    conditions: ['@mosherw/sync-system-source', 'module', 'browser', 'development|production'],
  },
  oxc: {
    jsx: { runtime: 'automatic', importSource: 'react' },
  },
  css: {
    modules: { localsConvention: 'camelCaseOnly' },
  },
  build: {
    target: 'es2023',
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    sourcemap: false,
  },
});
