/**
 * The beacio extension defines window.beacioIOS
 * wherever it runs, and a method the platform does not support rejects with NotSupportedError.
 * So the object's presence is never the whole guard, and no MCP text may say beacio exists on one
 * device only. Prose has no type to fence it with, so this walks EVERY string of EVERY
 * src/data/*.json file (a data file added later is walked too) and every string the tools return
 * for each of their enum inputs.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInstallPlan, FRAMEWORKS, PACKAGE_MANAGERS } from '../src/tools/install-plan.js';
import { runExample, PROFILES } from '../src/tools/example.js';
import { runDetectIOSSupport } from '../src/tools/detect-ios-support.js';
import { runIOSExtrasGuide, IOS_EXTRAS_APIS } from '../src/tools/ios-extras-guide.js';
import { runTroubleshoot, TOPICS } from '../src/tools/troubleshoot.js';
import { runSpecCitation } from '../src/tools/spec-citation.js';

type Text = readonly [where: string, text: string];

const DATA_DIR = join(import.meta.dirname, '..', 'src', 'data');
const readJson = (file: string): unknown => JSON.parse(readFileSync(join(DATA_DIR, file), 'utf8'));
const DATA_FILES = readdirSync(DATA_DIR)
  .filter((f) => f.endsWith('.json'))
  .sort();

/** Every string inside a value, with its path. */
function strings(value: unknown, path: string): Array<Text> {
  if (typeof value === 'string') {return [[path, value]];}
  if (Array.isArray(value)) {return value.flatMap((v, i) => strings(v, `${path}[${i}]`));}
  if (value && typeof value === 'object')
    {return Object.entries(value).flatMap(([k, v]) => strings(v, `${path}.${k}`));}
  return [];
}

function everyText(): Array<Text> {
  const specMethods = Object.keys((readJson('spec.json') as { methods: Record<string, unknown> }).methods);
  return [
    ...DATA_FILES.flatMap((file) => strings(readJson(file), file)),
    ...strings(runDetectIOSSupport(), 'beacio_detect_ios_support'),
    ...IOS_EXTRAS_APIS.flatMap((api) => strings(runIOSExtrasGuide({ api }), `beacio_ios_extras_guide(${api})`)),
    ...PROFILES.flatMap((profile) => strings(runExample({ profile }), `beacio_example(${profile})`)),
    ...TOPICS.flatMap((topic) => strings(runTroubleshoot({ topic }), `beacio_troubleshoot(${topic})`)),
    ...specMethods.flatMap((method) => strings(runSpecCitation({ method }), `beacio_spec_citation(${method})`)),
    ...FRAMEWORKS.flatMap((framework) =>
      PACKAGE_MANAGERS.flatMap((package_manager) =>
        [false, true].flatMap((include_ios_extras) =>
          strings(
            runInstallPlan({ framework, package_manager, include_ios_extras }),
            `beacio_install_plan(${framework}, ${package_manager}, ios_extras=${include_ios_extras})`,
          ),
        ),
      ),
    ),
  ];
}

const GUARD = /['"`]beacioIOS['"`] in window/;
const ONE_DEVICE_ONLY = /\bonly on (an? )?(iPhone|iPad|iOS)\b|\b(iPhone|iPad|iOS)[- ]only\b/;
/** Code that calls an iOS extras method must catch the rejection; any other text must name it. */
const callsExtra = (t: string): boolean => /window\.beacioIOS\.(?!getCapabilities)/.test(t);
const handles = (t: string): boolean =>
  t.includes(callsExtra(t) ? "err.name !== 'NotSupportedError'" : 'NotSupportedError');

const unhandled = (texts: ReadonlyArray<Text>): Array<Text> => texts.filter(([, t]) => GUARD.test(t) && !handles(t));
const oneDeviceOnly = (texts: ReadonlyArray<Text>): Array<string> =>
  texts.filter(([, t]) => ONE_DEVICE_ONLY.test(t)).map(([w, t]) => `${w}: ${t}`);

describe('window.beacioIOS: presence says the extension is there, not that a method is supported', () => {
  it('walks every data file and every tool output', () => {
    expect(DATA_FILES).toEqual(expect.arrayContaining(['detect.json', 'examples.json', 'ios-extras.json', 'troubleshoot.json']));
    const texts = everyText();
    for (const file of DATA_FILES) {expect(texts.some(([w]) => w.startsWith(file))).toBe(true);}
    expect(texts.filter(([w]) => w.startsWith('beacio_install_plan(')).length).toBeGreaterThan(100);
  });

  it('every text with the guard handles NotSupportedError (code catches it, prose names it)', () => {
    const texts = everyText();
    expect(unhandled(texts).map(([w]) => w)).toEqual([]);
    for (const api of ['backgroundSync', 'notifications', 'beacons', 'peripheral', 'programs'] as const) {
      const { example } = runIOSExtrasGuide({ api });
      expect(example, api).toContain("err.name !== 'NotSupportedError'");
      expect(example, api).toContain("err.name === 'InvalidStateError'");
    }
  });

  it('no text says beacio exists on one device only', () => {
    expect(oneDeviceOnly(everyText())).toEqual([]);
  });

  it('CONTROL: the checks reject the wording they replaced, in any data file', () => {
    expect(oneDeviceOnly([['detect.json', 'window.beacioIOS (present only on iPhone + beacio companion app)']])).toHaveLength(1);
    expect(oneDeviceOnly([['examples.json', "Feature-detect 'beacioIOS' in window — beacons are premium and iOS-only."]])).toHaveLength(1);
    // A file the first version of this test never read.
    const elsewhere = strings({ checklist: ['Background sync works only on iPhone.'] }, 'troubleshoot.json');
    expect(oneDeviceOnly(elsewhere)).toHaveLength(1);
    expect(oneDeviceOnly([['x', 'window.beacioIOS is present wherever the beacio extension runs.']])).toEqual([]);

    const bare = "if (!('beacioIOS' in window)) return;\nawait window.beacioIOS.peripheral.advertise({});";
    const caught = `try {\n  ${bare}\n} catch (err) {\n  if (err.name !== 'NotSupportedError') throw err;\n}`;
    expect(unhandled([['ios-extras.json', bare]])).toHaveLength(1);
    expect(unhandled([['ios-extras.json', caught]])).toEqual([]);
    expect(unhandled([['install-plan.json', 'Gate premium APIs behind `"beacioIOS" in window`.']])).toHaveLength(1);
    // IOS_EXTRAS_STEP (then PREMIUM_STEP) as a later change left it, gating on the presence check alone.
    const presenceOnly =
      "Feature-detect `'beacioIOS' in window` before using the iOS extras (background sync, background beacon scans, background write programs, peripheral mode) and hide the control when it is absent.";
    expect(unhandled([['install-plan.ts', presenceOnly]])).toHaveLength(1);
  });
});
