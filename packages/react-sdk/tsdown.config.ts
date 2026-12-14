import { defineConfig } from 'tsdown';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  entry: ['src/index.ts'],
  copy: ['src/styles.css'],
  format: ['cjs', 'esm'],
  target: 'es2020',
  tsconfig: 'tsconfig.build.json',
  outExtensions: ({ format }) => ({ js: format === 'es' ? '.mjs' : '.js', dts: '.d.ts' }),
  dts: { generator: 'tsgo', tsgo: { path: fileURLToPath(new URL('./bin/tsc', import.meta.resolve('typescript/package.json'))) } },
  clean: true,
  sourcemap: true,
  // Mappings and names only: no embedded sources (scripts/ci/lib/internal-traces.mjs).
  outputOptions: { sourcemapExcludeSources: true },
  minify: true,
  treeshake: true,
  deps: { neverBundle: [
    'react',
    'react-dom',
    '@beacio/core',
    '@beacio/core/detect',
  ] },
});
