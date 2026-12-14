import { defineConfig } from 'tsdown';

export default defineConfig({
  // AIDEV-NOTE: The browser-global bundle is separate from ./global because
  // that subpath is reserved for Navigator type augmentation imports.
  entry: { browser: 'src/index.ts' },
  format: ['iife'],
  target: 'es2020',
  platform: 'browser',
  globalName: 'BeacioCore',
  outputOptions: { entryFileNames: '[name].global.js', intro: '"use strict";', sourcemapExcludeSources: true },
  tsconfig: 'tsconfig.build.json',
  clean: false,
  minify: true,
  sourcemap: true,
  treeshake: true,
  dts: false,
  splitting: false,
});
