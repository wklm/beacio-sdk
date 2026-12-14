import policy from '../src/data/agent-guidance.json' with { type: 'json' };
import { deviceRecord } from '../src/tools/device-library.js';
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInstallPlan, FRAMEWORKS, PACKAGE_MANAGERS } from '../src/tools/install-plan.js';
import { runVerifyIntegration } from '../src/tools/verify-integration.js';
import { runExample, PROFILES } from '../src/tools/example.js';
import { runDetectIOSSupport } from '../src/tools/detect-ios-support.js';
import { runIOSExtrasGuide, IOS_EXTRAS_APIS, IOS_EXTRAS_DOC_PATH } from '../src/tools/ios-extras-guide.js';
import { runTroubleshoot, TOPICS } from '../src/tools/troubleshoot.js';
import { runSpecCitation } from '../src/tools/spec-citation.js';
import { ToolInputError } from '../src/tools/_common.js';

const DOCS_PREFIX = 'https://beacio.com/docs-md/';

it('distinguishes extension setup from activating a site on iPhone and full-width iPad', () => {
  const installation = /Settings → Apps → Safari → Extensions → beacio.{0,48}Allow Extension.{0,48}Other Websites → Allow/;
  const activation = /iPhone[^.]*Page Menu.{0,20}iPad[^.]*Manage Extensions[^.]*address bar.{0,24}beacio → Enable Web Bluetooth/;
  const plans = [
    runInstallPlan().steps,
    runDetectIOSSupport().notes,
    runTroubleshoot({ topic: 'extension-not-detected' }).checklist,
  ];
  for (const steps of plans) {
    expect(steps.join(' ')).toMatch(installation);
    expect(steps.join(' ')).toMatch(activation);
  }
  expect(runIOSExtrasGuide({ api: 'peripheral' }).prerequisites.join(' ')).toMatch(activation);
});

it('returns the same approval and phone rules across the plan, profiles and method reference', () => {
  const plan = runInstallPlan();
  expect(plan.steps).toContain(policy.consent);
  expect(plan.steps).toContain(policy.phone);
  expect(plan.steps).toContain(policy.protocol);
  expect(runInstallPlan({ intent: 'peripheral' }).steps).not.toContain(policy.protocol);
  expect(deviceRecord('switchbot-plug-mini').notice).toContain(policy.consent);
  expect(runSpecCitation({ method: 'BluetoothRemoteGATTCharacteristic.writeValue' }).caveats).toContain(policy.consent);
  const check = runVerifyIntegration({ intent: 'background' }).checks[0];
  expect(check.argv).toEqual(['beacio', 'check', '--intent', 'background', '--json']);
  expect(check.command).toBe(check.argv.join(' '));
});

describe('beacio_install_plan', () => {
  it('offers useful features immediately without requiring a profile or package manager', () => {
    const plan = runInstallPlan();
    expect(plan.intent).toBe('connect');
    expect(plan.actions.commands).toEqual([]);
    expect(plan.actions.files_to_edit).toHaveLength(1);
    expect(plan.actions.files_to_edit[0].insert).toContain('navigator.bluetooth.requestDevice');
    expect(plan.capabilities.map(c => c.api)).toEqual(expect.arrayContaining([
      'backgroundSync', 'peripheral', 'programs', 'notifications', 'beacons', 'liveActivity',
    ]));
    expect(plan.source_url).toBe(DOCS_PREFIX + 'quickstart.md');
    expect(runInstallPlan({ include_ios_extras: true }).capabilities.every(c => c.teardown && c.fallback)).toBe(true);
    expect(runInstallPlan({ intent: 'peripheral' }).capabilities[0].api).toBe('peripheral');
  });

  it('rejects unknown framework with ToolInputError', () => {
    expect(() =>
      // @ts-expect-error — deliberately invalid enum value
      runInstallPlan({ framework: 'solid', package_manager: 'npm' }),
    ).toThrow(ToolInputError);
  });

  it('exports the exact supported framework + package manager enums', () => {
    expect([...FRAMEWORKS]).toEqual(['html', 'react', 'vue', 'svelte', 'angular', 'next']);
    expect([...PACKAGE_MANAGERS]).toEqual(['npm', 'pnpm', 'yarn', 'bun', 'cdn']);
  });

  it('accepts framework preferences without requiring packages or patching server layouts', () => {
    for (const framework of FRAMEWORKS) {
      for (const package_manager of PACKAGE_MANAGERS) {
        const plan = runInstallPlan({ framework, package_manager });
        expect(plan.actions.commands).toEqual([]);
        if (framework !== 'html') {expect(plan.actions.files_to_edit).toEqual([]);}
        expect(plan.code_snippet).toContain('requestDevice');
      }
    }
  });
});

describe('beacio_verify_integration', () => {
  it('labels instructions separately from evidence', () => {
    const out = runVerifyIntegration({ framework: 'react' });
    expect(out.status).toBe('checklist');
    expect(out.checks[0].command).toBe('beacio check --json');
    expect(out.pass_criteria).toContain('cannot verify a device');
  });

  it('rejects unknown framework', () => {
    expect(() =>
      // @ts-expect-error — deliberately invalid framework
      runVerifyIntegration({ framework: 'solid' }),
    ).toThrow(ToolInputError);
  });

  it('is deterministic across calls', () => {
    expect(runVerifyIntegration({ framework: 'vue' })).toEqual(runVerifyIntegration({ framework: 'vue' }));
  });
});

describe('beacio_example', () => {
  it('returns code + preconditions + spec citations for a known profile', () => {
    const out = runExample({ profile: 'heart-rate' });
    expect(out.code.length).toBeGreaterThan(0);
    expect(out.preconditions.length).toBeGreaterThan(0);
    expect(out.spec_citations.length).toBeGreaterThan(0);
    expect(out.source_url).toBe(`${DOCS_PREFIX}recipes.md#heart-rate`);
  });

  it('covers every canonical profile', () => {
    for (const profile of PROFILES) {
      const out = runExample({ profile });
      expect(out.code.length).toBeGreaterThan(0);
    }
  });

  // examples.json cannot import IOS_EXTRAS_DOC_PATH, so its iOS extras citations copy the path;
  // this ties every copy to the constant, so a rename of either alone fails here.
  it('cites the iOS extras page only at IOS_EXTRAS_DOC_PATH', () => {
    const citing = PROFILES.flatMap((profile) =>
      runExample({ profile })
        .spec_citations.filter((c) => c.startsWith('beacio iOS extras §'))
        .map((c) => [profile, c] as const),
    );
    expect(citing.map(([profile]) => profile)).toEqual(['beacon', 'peripheral-chat']);
    for (const [, citation] of citing) {expect(citation.endsWith(`see /docs-md${IOS_EXTRAS_DOC_PATH}.`)).toBe(true);}
  });

  const MCP_ROOT = join(import.meta.dirname, '..');
  const DATA_DIR = join(MCP_ROOT, 'src/data');
  const SITE_PUBLIC = join(MCP_ROOT, '../../website-src/public');
  it.runIf(existsSync(SITE_PUBLIC))('every docs-md path the data files cite is a page the site serves', () => {
    const cited = readdirSync(DATA_DIR)
      .filter((f) => f.endsWith('.json'))
      .flatMap((f) => readFileSync(join(DATA_DIR, f), 'utf8').match(/\/docs-md\/[\w./-]+\.md/g) ?? []);
    expect(cited.length).toBeGreaterThan(0);
    expect(cited.filter((p) => !existsSync(join(SITE_PUBLIC, p)))).toEqual([]);
  });

  it('rejects unknown profile', () => {
    expect(() =>
      // @ts-expect-error — deliberately invalid profile
      runExample({ profile: 'temperature' }),
    ).toThrow(ToolInputError);
  });
});

describe('beacio_detect_ios_support', () => {
  it('returns a detection snippet and window.beacioIOS global name', () => {
    const out = runDetectIOSSupport();
    expect(out.detection_snippet).toContain('navigator.bluetooth');
    expect(out.global_name).toBe('window.beacioIOS');
    expect(out.source_url).toBe(`${DOCS_PREFIX}is-web-bluetooth-supported-in-safari.md`);
  });

  it('keeps operator enrollment out of preview recovery in either standalone tool', () => {
    for (const instructions of [
      runDetectIOSSupport().notes,
      runTroubleshoot({ topic: 'notifications-not-firing' }).checklist,
    ]) {
      const advice = instructions.join(' ');
      expect(advice).toContain('preview origin has its own 30 days');
      expect(advice).toContain('only for the exact stable production origin');
      expect(advice).toContain('https://beacio.com/docs#registered-websites');
      expect(advice).toContain('intake is open');
      expect(advice).toContain('explicit operator approval');
    }
  });

  it('includes non-empty gotcha notes', () => {
    const out = runDetectIOSSupport();
    expect(out.notes.length).toBeGreaterThan(0);
    for (const note of out.notes) {expect(note.length).toBeGreaterThan(10);}
  });

  // AIDEV-NOTE: A Home Screen web app (Open as Web App ON) runs standalone
  // and Safari extensions never load there, so navigator.bluetooth stays undefined
  // however correctly beacio is installed. The notes must name that dead end, or an
  // agent reading them re-runs the install loop forever.
  //
  // BOTH signals are required: isIOSHomeScreenWebApp (packages/core/src/detect/detect.ts),
  // website-src/scripts/home.js and website-src/scripts/setup-verify.js all accept
  // `navigator.standalone === true` OR `matchMedia('(display-mode: standalone)').matches`,
  // because the display-mode query is the only signal a third-party-browser web app
  // (iOS 16.4+) raises. A note naming only the WebKit signal would have an agent ship a
  // detector strictly weaker than beacio's own, and send a Chrome/Edge web-app user who
  // already owns the app back to the App Store — the Home Screen loop this row exists to break.
  it('names the Home Screen web app dead end in the notes, with both standalone signals', () => {
    const out = runDetectIOSSupport();
    const note = out.notes.find((n) => /Home Screen/.test(n));
    expect(note, 'no note mentions the Home Screen web app dead end').toBeDefined();
    expect(note).toMatch(/navigator\.standalone/);
    expect(note).toMatch(/display-mode: standalone/);
  });

  // Safari on a Mac is its own platform in @beacio/core/detect, served by initBeacio.
  // An agent needs the predicate's name and the two facts a Mac setup turns on: the
  // macOS 26.0 floor on Apple silicon, and the site grant in Safari's extension
  // settings (the destination only: no menu route, which is not confirmed on a Mac).
  it("names Mac Safari: isMacSafari, the macOS 26.0 floor on Apple silicon and Safari's extension settings", () => {
    const note = runDetectIOSSupport().notes.find((n) => /isMacSafari/.test(n));
    expect(note, 'no note names isMacSafari').toBeDefined();
    expect(note).toMatch(/macOS 26\.0/);
    expect(note).toMatch(/Apple silicon/);
    expect(note).toMatch(/Safari's extension settings/);
    expect(note).toMatch(/initBeacio\(\)` serves a Mac/);
  });

  it('is deterministic across calls', () => {
    expect(runDetectIOSSupport()).toEqual(runDetectIOSSupport());
  });
});

describe('beacio_ios_extras_guide', () => {
  it('returns a description + runnable example + App Store flag for backgroundSync', () => {
    const out = runIOSExtrasGuide({ api: 'backgroundSync' });
    expect(out.description.length).toBeGreaterThan(0);
    expect(out.example.length).toBeGreaterThan(0);
    expect(out.requires_app_store).toBe(true);
    expect(out.source_url.startsWith(`${DOCS_PREFIX}${IOS_EXTRAS_DOC_PATH.slice(1)}#`)).toBe(true);
  });

  it('covers every iOS extras API enum', () => {
    for (const api of IOS_EXTRAS_APIS) {
      const out = runIOSExtrasGuide({ api });
      expect(out.description.length).toBeGreaterThan(0);
    }
  });

  const PKG_ROOT = join(import.meta.dirname, '..');
  const EXTRAS_MD = join(PKG_ROOT, '../../website-src/public/docs-md', IOS_EXTRAS_DOC_PATH);

  it.runIf(existsSync(EXTRAS_MD))('every guide source_url anchor resolves to a real heading in the iOS extras page', () => {
    // AIDEV-NOTE: REQ-PRD-04 regression guard. whiteLabel was enumerated in
    // the API list but HASHES.whiteLabel=undefined, so the guide returned a bare
    // page URL with no #anchor while every other API resolves to a real
    // heading. This guard fails on any enumerated-but-undocumented iOS extra so
    // a dead source_url cannot silently return.
    //
    // The heading→anchor match is ALGORITHM-INDEPENDENT: the 5 known-good hashes
    // are hand-maintained and do not match any single off-the-shelf slugger (e.g.
    // background-sync's hash carries a 3-hyphen quirk). Stripping every non-[a-z0-9]
    // char from both the fragment and the heading text reproduces all 5 mappings,
    // so this won't false-fail on the slug quirks.
    const md = readFileSync(EXTRAS_MD, 'utf8');
    const norm = (s: string) => s.toLowerCase().replaceAll(/[^a-z0-9]+/g, '');
    const headingKeys = new Set(
      [...md.matchAll(/^#{1,6}\s+(.+)$/gm)].map((m) => norm(m[1].trim())),
    );

    for (const api of IOS_EXTRAS_APIS) {
      const { source_url } = runIOSExtrasGuide({ api });
      const hashIdx = source_url.indexOf('#');
      // Must carry a #fragment — a bare page URL is a dead anchor.
      expect(hashIdx, `${api}: source_url has no #anchor (${source_url})`).toBeGreaterThan(-1);
      const fragment = source_url.slice(hashIdx + 1);
      expect(
        headingKeys.has(norm(fragment)),
        `${api}: anchor "#${fragment}" matches no heading in the iOS extras page`,
      ).toBe(true);
    }
  });

  it('rejects unknown API', () => {
    expect(() =>
      // @ts-expect-error — deliberately invalid api
      runIOSExtrasGuide({ api: 'magic' }),
    ).toThrow(ToolInputError);
  });
});

describe('beacio_troubleshoot', () => {
  it('distinguishes live subscriptions from companion alerts and rejects an invalid template URL', () => {
    const checklist = runTroubleshoot({ topic: 'notifications-not-firing' }).checklist.join('\n');
    expect(checklist).toContain('startNotifications()');
    expect(checklist).toContain('No iOS alert permission');
    expect(checklist).toContain('SecurityError');
    expect(checklist).not.toContain('dropped silently');
  });
  it('returns a checklist and a common fix for a known topic', () => {
    const out = runTroubleshoot({ topic: 'extension-not-detected' });
    expect(out.checklist.length).toBeGreaterThan(0);
    expect(out.common_fix.length).toBeGreaterThan(0);
    expect(out.source_url).toBe(`${DOCS_PREFIX}troubleshooting/extension-not-detected.md`);
  });

  it('covers every supported topic', () => {
    for (const topic of TOPICS) {
      const out = runTroubleshoot({ topic });
      expect(out.checklist.length).toBeGreaterThan(0);
    }
  });

  // AIDEV-NOTE: Same dead end from the troubleshooting side — the
  // extension-not-detected checklist is what an agent walks when the SDK reports
  // "not installed", and inside a Home Screen web app every other row is a no-op.
  //
  // ROW ORDER is the mechanism, so it is asserted, not just documented: the rows for the App Store
  // install, the Settings walk and "Allow on Every Website" are exactly the ones that send a
  // user who ALREADY owns the app back to the App Store, so the dead end has to be ruled out
  // before an agent walks them. Both standalone signals are required for the same reason as
  // the detect.json note above — a third-party-browser web app (iOS 16.4+) raises only the
  // display-mode query.
  it('rules the Home Screen web app dead end out FIRST in the extension-not-detected checklist', () => {
    const out = runTroubleshoot({ topic: 'extension-not-detected' });
    const row = out.checklist.find((item) => /Home Screen/.test(item));
    expect(row, 'no checklist row mentions the Home Screen web app dead end').toBeDefined();
    expect(row).toMatch(/navigator\.standalone/);
    expect(row).toMatch(/display-mode: standalone/);
    expect(out.checklist[0], 'the Home Screen row must come before the App Store rows').toMatch(
      /Home Screen/,
    );
  });

  it('has a Mac row in the extension-not-detected checklist, after the Home Screen row', () => {
    const out = runTroubleshoot({ topic: 'extension-not-detected' });
    const row = out.checklist.find((item) => /On a Mac/.test(item));
    expect(row, 'no checklist row covers Safari on a Mac').toBeDefined();
    expect(row).toMatch(/macOS 26\.0/);
    expect(row).toMatch(/Apple silicon/);
    expect(row).toMatch(/Safari's extension settings/);
    expect(out.checklist[0]).toMatch(/Home Screen/);
  });

  it('rejects unknown topic', () => {
    expect(() =>
      // @ts-expect-error — deliberately invalid topic
      runTroubleshoot({ topic: 'wifi' }),
    ).toThrow(ToolInputError);
  });
});

describe('beacio_spec_citation', () => {
  const page = join(import.meta.dirname, '../../../website-src/public/docs-md/api-reference.md');
  it.runIf(existsSync(page))('every API citation resolves to the corresponding method heading', () => {
    const { methods } = JSON.parse(readFileSync(join(import.meta.dirname, '../src/data/spec.json'), 'utf8'));
    const headings = readFileSync(page, 'utf8').split('\n').filter(line => line.startsWith('### `'));
    for (const method of Object.keys(methods)) {
      const match = headings.filter(line => line.startsWith('### `' + method + '('));
      expect(match, method).toHaveLength(1);
      const id = match[0].toLowerCase().replaceAll(/[^a-z0-9]/g, '');
      expect(runSpecCitation({ method }).source_url).toBe(DOCS_PREFIX + 'api-reference.md#' + id);
    }
  });

  it('returns the W3C spec URL and a docs-md api-reference anchor', () => {
    const out = runSpecCitation({ method: 'navigator.bluetooth.requestDevice' });
    expect(out.spec_url).toMatch(/webbluetoothcg\.github\.io\/web-bluetooth/);
    expect(out.summary.length).toBeGreaterThan(0);
    expect(out.source_url.startsWith(`${DOCS_PREFIX}api-reference.md#`)).toBe(true);
  });

  it.each(['constructor', 'toString', '__proto__'])('rejects an inherited name %s', method => {
    expect(() => runSpecCitation({ method })).toThrow(ToolInputError);
  });

  it('rejects empty method', () => {
    expect(() => runSpecCitation({ method: '' })).toThrow(ToolInputError);
    expect(() => runSpecCitation({ method: '   ' })).toThrow(ToolInputError);
  });

  it('rejects unknown method with a helpful list', () => {
    try {
      runSpecCitation({ method: 'navigator.bluetooth.teleport' });
      throw new Error('expected throw');
    } catch (error) {
      expect(error).toBeInstanceOf(ToolInputError);
      expect((error as Error).message).toMatch(/navigator\.bluetooth\.requestDevice/);
    }
  });
});
