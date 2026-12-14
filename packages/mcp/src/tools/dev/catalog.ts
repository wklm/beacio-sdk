/**
 * Shared developer-tool catalog.
 *
 * `search-docs` (topic-centric, URL-bearing) and `find-examples` (file-centric,
 * line-bearing) historically hand-maintained two overlapping catalogs with
 * divergent fields and divergent scoring weights. This module unifies the *data*
 * into a single list of {@link CatalogEntry} records and the *ranking* into one
 * {@link scoreEntry} function that branches by query intent ('docs' | 'examples')
 * so it reproduces each tool's original top results exactly.
 *
 * Each entry may carry a docs facet (topic + url), an examples facet
 * (file + line), or both. A tool only ranks entries that expose the facet it
 * needs, then projects them into its own public output shape. Scoring weights are
 * intentionally NOT shared between intents — they are preserved verbatim from the
 * two original implementations to keep ranking stable (see the dev-catalog
 * stability snapshot test).
 */

type CatalogIntent = 'docs' | 'examples';

interface CatalogEntry {
  /** Stable identifier, unique within the catalog. */
  id: string;
  /** Docs facet — human-readable topic title (search-docs identity). */
  topic?: string;
  /** Docs facet — canonical documentation URL. */
  url?: string;
  /** Examples facet — repo-relative source path (find-examples identity). */
  file?: string;
  /** Examples facet — line number the snippet starts at. */
  line?: number;
  /** Short prose/code excerpt surfaced to the caller. */
  snippet: string;
  /** Lowercased match terms (exact-token matches score highest). */
  keywords: Array<string>;
  /** Coarse grouping (core, profiles, react, detect, testing, mcp, docs...). */
  category: string;
}

/**
 * Single source of truth for both developer search tools.
 *
 * Doc-only entries (topic+url, no file) populate search-docs; example-only
 * entries (file+line, no topic) populate find-examples. Where a concept appears
 * in both original catalogs the snippet/keywords differ enough that they remain
 * distinct entries rather than being force-merged — merging identity-disjoint
 * rows would not change either tool's results and would muddy the snippets.
 */
const CATALOG: Array<CatalogEntry> = [
  // ── Docs facet (formerly DOC_INDEX) ──────────────────────────────────────
  {
    id: 'docs:quickstart',
    topic: 'Quick Start',
    url: 'https://beacio.com/docs-md/quickstart.md',
    snippet:
      'Use navigator.bluetooth in iOS Safari with the beacio extension. SDK install and polyfill are optional.',
    keywords: ['quickstart', 'install', 'setup', 'getting started', 'polyfill', 'auto', 'import'],
    category: 'docs',
  },
  {
    id: 'docs:api-beacio',
    topic: 'API Reference — Beacio class',
    url: 'https://github.com/wklm/beacio-sdk/blob/main/packages/core/README.md#api',
    snippet:
      'The Beacio class provides requestDevice, getAvailability, and platform detection. Optional wrapper around Web Bluetooth.',
    keywords: ['api', 'beacio', 'class', 'requestDevice', 'getAvailability', 'platform', 'reference'],
    category: 'docs',
  },
  {
    id: 'docs:api-device',
    topic: 'API Reference — BeacioDevice class',
    url: 'https://github.com/wklm/beacio-sdk/blob/main/packages/core/README.md#beaciodevice',
    snippet:
      'BeacioDevice wraps BluetoothDevice with connect, disconnect, read, write, subscribe, and notifications methods.',
    keywords: ['api', 'device', 'connect', 'disconnect', 'read', 'write', 'subscribe', 'notifications', 'gatt'],
    category: 'docs',
  },
  {
    id: 'docs:api-error',
    topic: 'API Reference — BeacioError',
    url: 'https://github.com/wklm/beacio-sdk/blob/main/packages/core/README.md#beacioerror',
    snippet:
      'BeacioError provides typed error codes (DEVICE_NOT_FOUND, GATT_OPERATION_FAILED, etc.) with recovery suggestions.',
    keywords: ['api', 'error', 'beacioerror', 'code', 'suggestion', 'handle', 'catch'],
    category: 'docs',
  },
  {
    id: 'docs:react',
    topic: 'React SDK',
    url: 'https://github.com/wklm/beacio-sdk/blob/main/packages/react-sdk/README.md#hooks',
    snippet:
      '@beacio/react provides BeacioProvider, useBeacio, useDevice, useNotifications hooks, and ready-made UI components.',
    keywords: ['react', 'hooks', 'provider', 'useBeacio', 'useDevice', 'useNotifications', 'component', 'jsx', 'tsx'],
    category: 'docs',
  },
  {
    id: 'docs:profiles',
    topic: 'Typed Profiles',
    url: 'https://github.com/wklm/beacio-sdk/blob/main/packages/core/src/profiles/index.ts',
    snippet:
      '@beacio/core/profiles ships HeartRateProfile, BatteryProfile, DeviceInfoProfile plus defineProfile for custom BLE profiles.',
    keywords: ['profiles', 'heart rate', 'battery', 'device info', 'defineProfile', 'typed', 'parsing', 'hr', 'bpm'],
    category: 'docs',
  },
  {
    id: 'docs:detect',
    topic: 'iOS Detection & Install Banner',
    url: 'https://beacio.com/docs.md#optional-sdk',
    snippet:
      'Use initBeacio from @beacio/core/detect for optional setup help on a public, shareable page. A private page should use a plain setup link.',
    keywords: ['detect', 'ios', 'safari', 'banner', 'install', 'extension', 'initBeacio', 'window.beacioIOS'],
    category: 'docs',
  },
  {
    id: 'docs:errors',
    topic: 'Error Codes & Troubleshooting',
    url: 'https://github.com/wklm/beacio-sdk/blob/main/packages/core/README.md#error-handling',
    snippet:
      'See the beacio://errors reference for SDK error codes including BLUETOOTH_UNAVAILABLE, EXTENSION_NOT_INSTALLED, DEVICE_NOT_FOUND, and more with fixes.',
    keywords: ['errors', 'troubleshoot', 'debug', 'fix', 'not working', 'disconnect', 'permission', 'timeout'],
    category: 'docs',
  },
  {
    id: 'docs:user-gesture',
    topic: 'User Gesture Requirement',
    url: 'https://beacio.com/docs-md/quickstart.md',
    snippet:
      'requestDevice() MUST be called from a user gesture (click/tap). Never call it from useEffect, setTimeout, or page load on iOS Safari.',
    keywords: ['gesture', 'click', 'tap', 'user', 'securityerror', 'useEffect', 'page load', 'button'],
    category: 'docs',
  },

  {
    id: 'docs:background',
    topic: 'Background BLE features',
    url: 'https://beacio.com/docs-md/premium.md',
    snippet: 'Keep a link while hidden, register alerts or run a bounded program. Check the website pass and offer Stop.',
    keywords: ['background', 'backgroundSync', 'alerts', 'beacons', 'programs', 'declareProgram'],
    category: 'docs',
  },
  {
    id: 'docs:peripheral',
    topic: 'Peripheral mode',
    url: 'https://beacio.com/docs-md/premium.md',
    snippet: 'Advertise a GATT service from the phone. Check the website pass and companion app. Skip the chooser.',
    keywords: ['peripheral', 'advertise', 'advertising', 'subscriber', 'addService'],
    category: 'docs',
  },

  // ── Examples facet (formerly EXAMPLE_INDEX) ───────────────────────────────
  {
    id: 'ex:core-beacio',
    file: 'packages/core/src/beacio.ts',
    line: 151,
    snippet: 'class Beacio { requestDevice(opts) { ... } getAvailability() { ... } }',
    category: 'core',
    keywords: ['beacio', 'class', 'requestDevice', 'getAvailability', 'core', 'entry point'],
  },
  {
    id: 'ex:core-device',
    file: 'packages/core/src/device.ts',
    line: 71,
    snippet: 'class BeacioDevice { connect() disconnect() read() write() subscribe() }',
    category: 'core',
    keywords: ['device', 'connect', 'disconnect', 'read', 'write', 'subscribe', 'gatt'],
  },
  {
    id: 'ex:core-errors',
    file: 'packages/core/src/errors.ts',
    line: 88,
    snippet: 'class BeacioError { code: BeacioErrorCode; suggestion: string; static from() }',
    category: 'core',
    keywords: ['error', 'beacioerror', 'code', 'suggestion', 'from', 'handle'],
  },
  {
    id: 'ex:core-uuids',
    file: 'packages/core/src/uuid.ts',
    line: 151,
    snippet: 'resolveUUID(name, kind?) getServiceName(uuid) getCharacteristicName(uuid)',
    category: 'core',
    keywords: ['uuid', 'resolve', 'service', 'characteristic', 'name', 'lookup'],
  },
  {
    id: 'ex:profiles-heart-rate',
    file: 'packages/core/src/profiles/heart-rate.ts',
    line: 69,
    snippet: 'class HeartRateProfile extends BaseProfile { onHeartRate(cb) readSensorLocation() }',
    category: 'profiles',
    keywords: ['heart rate', 'profile', 'bpm', 'sensor', 'hr', 'health'],
  },
  {
    id: 'ex:profiles-battery',
    file: 'packages/core/src/profiles/battery.ts',
    line: 31,
    snippet: 'class BatteryProfile extends BaseProfile { readLevel() onLevelChange(cb) }',
    category: 'profiles',
    keywords: ['battery', 'profile', 'level', 'power', 'percent'],
  },
  {
    id: 'ex:profiles-device-info',
    file: 'packages/core/src/profiles/device-info.ts',
    line: 56,
    snippet: 'class DeviceInfoProfile extends BaseProfile { readAll() readManufacturerName() }',
    category: 'profiles',
    keywords: ['device info', 'profile', 'manufacturer', 'serial', 'firmware', 'model'],
  },
  {
    id: 'ex:profiles-define',
    file: 'packages/core/src/profiles/base.ts',
    line: 272,
    snippet: 'defineProfile({ name, service, characteristics }) -> Profile class',
    category: 'profiles',
    keywords: ['defineProfile', 'custom', 'profile', 'define', 'create', 'build'],
  },
  {
    id: 'ex:react-provider',
    file: 'packages/react-sdk/src/core/BeacioProvider.tsx',
    line: 77,
    snippet: 'BeacioProvider config={{ installPrompt, operatorName, startOnboardingUrl, appStoreUrl }} ble?',
    category: 'react',
    keywords: ['react', 'provider', 'beacioprovider', 'installPrompt', 'config'],
  },
  {
    id: 'ex:detect-index',
    file: 'packages/core/src/detect/index.ts',
    line: 200,
    snippet: 'initBeacio({ operatorName }) on public pages. isExtensionInstalled() returns a promise and can include an inactive extension.',
    category: 'detect',
    keywords: ['detect', 'ios', 'safari', 'banner', 'initBeacio', 'install'],
  },
  {
    id: 'ex:mcp-server',
    file: 'packages/mcp/src/server.ts',
    line: 26,
    snippet: 'buildServer(opts): McpServer — registers the tools the flags select',
    category: 'mcp',
    keywords: ['mcp', 'server', 'tool', 'register', 'flags', 'buildserver'],
  },
  {
    id: 'ex:mcp-install-plan',
    file: 'packages/mcp/src/tools/install-plan.ts',
    line: 81,
    snippet: 'runInstallPlan({ framework?, package_manager?, intent?, include_ios_extras? }) -> steps, code_snippet, actions, capabilities',
    category: 'mcp',
    keywords: ['install', 'plan', 'framework', 'package manager', 'mcp tool'],
  },
  {
    id: 'ex:mcp-example',
    file: 'packages/mcp/src/tools/example.ts',
    line: 45,
    snippet: 'runExample({ profile }) -> code, html, preconditions, spec_citations',
    category: 'mcp',
    keywords: ['example', 'code', 'snippet', 'profile', 'mcp tool', 'copy-paste'],
  },
];

/** Entries exposing the docs facet (topic + url), in catalog order. */
export const DOC_ENTRIES: Array<CatalogEntry> = CATALOG.filter(
  (e) => e.topic !== undefined && e.url !== undefined,
);

/** Entries exposing the examples facet (file + line), in catalog order. */
export const EXAMPLE_ENTRIES: Array<CatalogEntry> = CATALOG.filter(
  (e) => e.file !== undefined && e.line !== undefined,
);

/**
 * Score one entry against a tokenized query under a given intent.
 *
 * The two intents apply DIFFERENT weights, preserved verbatim from the original
 * tools — unifying the weights would shift rankings. Callers should only pass
 * entries that expose the facet matching the intent (use {@link DOC_ENTRIES} /
 * {@link EXAMPLE_ENTRIES}).
 *
 *  - docs:     topic-token +10, exact-keyword +8, any-text +3,
 *              exact topic == query +20, exact full-text == query +15
 *  - examples: exact-keyword +10, file-substring +5, snippet-substring +5,
 *              category == token +8, any-text +2, exact file == query +20
 */
function scoreEntry(
  entry: CatalogEntry,
  query: string,
  queryTokens: Array<string>,
  intent: CatalogIntent,
): number {
  let score = 0;

  if (intent === 'docs') {
    const topic = entry.topic ?? '';
    const entryText =
      `${topic} ${entry.snippet} ${entry.keywords.join(' ')}`.toLowerCase();

    for (const token of queryTokens) {
      if (topic.toLowerCase().includes(token)) {score += 10;}
      if (entry.keywords.some((k) => k.toLowerCase() === token)) {score += 8;}
      if (entryText.includes(token)) {score += 3;}
    }

    if (topic.toLowerCase() === query) {score += 20;}
    if (entryText === query) {score += 15;}
    return score;
  }

  // intent === 'examples'
  const file = entry.file ?? '';
  const entryText =
    `${file} ${entry.snippet} ${entry.keywords.join(' ')}`.toLowerCase();

  for (const token of queryTokens) {
    if (entry.keywords.some((k) => k.toLowerCase() === token)) {score += 10;}
    if (file.toLowerCase().includes(token)) {score += 5;}
    if (entry.snippet.toLowerCase().includes(token)) {score += 5;}
    if (entry.category.toLowerCase() === token) {score += 8;}
    if (entryText.includes(token)) {score += 2;}
  }

  if (file.toLowerCase() === query) {score += 20;}
  return score;
}

/**
 * Rank catalog entries for a query under an intent. Filters out zero-score
 * entries and sorts by descending score (stable sort preserves catalog order
 * for ties, matching the original tools' behavior).
 */
export function rankCatalog(
  entries: Array<CatalogEntry>,
  rawQuery: string,
  intent: CatalogIntent,
): Array<{ entry: CatalogEntry; score: number }> {
  const query = rawQuery.trim().toLowerCase();
  const queryTokens = query.split(/\s+/);

  return entries
    .map((entry) => ({ entry, score: scoreEntry(entry, query, queryTokens, intent) }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
}
