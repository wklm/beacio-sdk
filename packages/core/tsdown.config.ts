import { defineConfig } from 'tsdown';
import { fileURLToPath } from 'node:url';
import { transformSync, type TransformOptions } from 'esbuild';

/**
 * The property names esbuild renames in the npm ESM/CJS chunks. NPM_MINIFY_OPTIONS.mangleProps is
 * this list as one anchored alternation of escaped literals, so it matches a property name when the
 * whole name is an entry. esbuild renames a matching name where it is an unquoted property name
 * (class member, member access, object or destructuring key) and does not read TypeScript
 * visibility. A quoted key or string is left, as mangleQuoted is unset, unless it carries esbuild's
 * @__KEY__ comment mark.
 *
 * Each entry, as audited, is a `private` class member; or a key of an internal deps object or type
 * literal (getReconnectGate, charCache, recoveryRegistry, emitError, emitQueueOverflow,
 * emitSubscriptionLost); or abortInFlightWrites, a method of WriteChunker, a
 * class no entry exports.
 *
 * tests/dist-public-member-names.test.ts checks this list. Its header states what each arm matches
 * and misses; in short:
 * - S, a type assertion `npm run typecheck` compiles: an entry among the string keys `keyof` gives
 *   for a value one of the 11 entry modules exports (for a class: its static side, and its instance
 *   side when its constructor is public) is a type error.
 * - B(i): fails on an entry that is, in the dist .d.ts files or @types/web-bluetooth, the name of a
 *   member or parameter property that is not `private`; of a class, function, variable, enum,
 *   interface, type alias or namespace declaration; or of either side of an import or export
 *   specifier; or the text of a string literal type. It also fails on an entry that is an own
 *   property name on the prototype chains the test walks from globalThis. It skips `private`
 *   members, so it passes on an entry declared only as one.
 * - B(ii): fails unless esbuild, given NPM_MINIFY_OPTIONS, renames exactly these names among its probe
 *   names (the B(i) names, the list, and `_name`/`name_` variants of each entry).
 * - A: fails when a built ESM or CJS exported class lacks a method, accessor or static that its dist
 *   .d.ts class (or a base class declared there) declares and that is not `private`, not optional
 *   and, when the exported class is abstract, not abstract; or an exported object lacks a member
 *   declared without `?` in the dist .d.ts inline type literal or enum of the export's own name.
 */
export const MANGLED_INTERNAL_PROPS = [
  'abortInFlightWrites', 'addToRecoveryRegistry', 'assertConnectionCapacity', 'autoReconnectAbort',
  'autoReconnectConfig', 'charCache', 'deactivateNotificationState', 'deleteNotificationStateIfIdle',
  'deriveChunkSize', 'deriveChunkSizeFromMtu', 'detachNotificationListener', 'disconnectListeners', 'emitError',
  'emitQueueOverflow', 'emitSubscriptionLost', 'errorFactory', 'errorListeners', 'gattCache', 'getReconnectGate',
  'handleDisconnect', 'handleNotification', 'lastDisconnectReason', 'mergeOptionalServices',
  'normalizeMaxConnections', 'normalizeRequestDeviceOptions', 'notificationManager', 'notificationStates',
  'primaryServicesCache', 'queueOverflowListeners', 'reconnectGate', 'reconnectedListeners', 'recoveryRegistry',
  'registerNotificationConsumer', 'removeFromRecoveryRegistry', 'serviceCache', 'stopNotificationsSafely',
  'subscriptionLostListeners', 'syncNotificationState', 'teardownSubscriptions',
  'unsupportedFeatureErrorFactory', 'validateMaxQueueSize', 'wrapDevice', 'writeChunker',
] as const;

/** `name` as RegExp source that matches the name's own characters (metacharacters escaped). */
const literal = (name: string): string => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The esbuild options renderChunk applies to every npm ESM/CJS chunk, beyond the per-chunk keys. */
export const NPM_MINIFY_OPTIONS = {
  minify: true,
  target: 'es2020',
  mangleProps: new RegExp(`^(?:${MANGLED_INTERNAL_PROPS.map(literal).join('|')})$`),
} as const satisfies TransformOptions;

let mangleCache: Record<string, string | false> = {};

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    auto: 'src/auto.ts',
    global: 'src/global.ts',
    // @beacio/core/detect subpath — folded in from the former @beacio/detect
    // package (B10-d): the iOS install-banner / onboarding surface
    // (initBeacio / showInstallBanner / removeInstallBanner / presentError).
    // Maps to dist/detect/index.{js,mjs,d.ts}.
    'detect/index': 'src/detect/index.ts',
    // Optional evidence and pure codecs. Keep the device library out of the default entry.
    'devices/index': 'src/devices/index.ts',
    // @beacio/core/profiles subpath — folded in from the former @beacio/profiles
    // package (B10-1). Each maps to dist/profiles/<name>.{js,mjs,d.ts}.
    'profiles/index': 'src/profiles/index.ts',
    'profiles/heart-rate': 'src/profiles/heart-rate.ts',
    'profiles/battery': 'src/profiles/battery.ts',
    'profiles/device-info': 'src/profiles/device-info.ts',
    'profiles/nordic-uart': 'src/profiles/nordic-uart.ts',
    'profiles/serial-ffe0': 'src/profiles/serial-ffe0.ts',
    // @beacio/core/testing subpath — folded in from the former @beacio/testing
    // package (B10-t): the hardware-free mock/virtual Web Bluetooth surface
    // (installMockBluetooth / createMockBluetooth / MockBluetooth + mock GATT).
    // Powers the "playground" first-run in the campaign narrative. Maps to
    // dist/testing/index.{js,mjs,d.ts}. Pure e2e-harness bits (Vitest configs,
    // __tests__/) were dropped — they don't belong in core.
    'testing/index': 'src/testing/index.ts',
  },
  // Declarations come from the ESM build only: both formats write the same .d.ts names, and a
  // second (CJS) declaration build leaves an unreferenced copy of the shared declaration chunk
  // (rolldown-plugin-dts 0.30, tsdown 0.23.7).
  format: { cjs: { dts: false }, esm: {} },
  // The published maps carry mappings and names only: an embedded source would publish every
  // comment of the file (scripts/ci/lib/internal-traces.mjs refuses a map with sourcesContent).
  outputOptions: { strict: true, sourcemapExcludeSources: true },
  target: 'es2020',
  outExtensions: ({ format }) => ({ js: format === 'es' ? '.mjs' : '.js', dts: '.d.ts' }),
  tsconfig: 'tsconfig.build.json',
  dts: { generator: 'tsgo', tsgo: { path: fileURLToPath(new URL('./bin/tsc', import.meta.resolve('typescript/package.json'))) } },
  clean: true,
  sourcemap: true,
  treeshake: true,
  // AIDEV-NOTE: B10-d folded @beacio/detect INTO this package (src/detect/). The
  // install-banner surface auto.ts pulls in via `await import('./detect')` is now
  // local code — code-split by esbuild into its own dynamic chunk so the eager
  // polyfill graph never carries the banner UI. There is no longer a detect↔core
  // cycle to guard against, so no `external` entry is needed.
  // Every npm ESM/CJS chunk is minified with NPM_MINIFY_OPTIONS. The doc comment on
  // MANGLED_INTERNAL_PROPS (above) says which names that renames and where, and what each arm of
  // tests/dist-public-member-names.test.ts matches. The shared esbuild mangle cache keeps chunk
  // references consistent. The list sits in this file because scripts/source-fingerprint.mjs hashes
  // the tsdown configs as bytes and does not follow their imports. The browser configs
  // (tsdown.browser*.config.ts) set no mangleProps.
  minify: false,
  plugins: [{
    name: 'private-sdk-minify',
    renderChunk(code, chunk) {
      if (chunk.fileName.endsWith('.d.ts')) return null;
      const result = transformSync(code, {
        ...NPM_MINIFY_OPTIONS,
        sourcefile: chunk.fileName,
        sourcemap: 'external',
        mangleCache,
      });
      mangleCache = result.mangleCache ?? {};
      return { code: result.code, map: result.map };
    },
  }],
});
