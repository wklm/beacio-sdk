import { describe, expect, it } from 'vitest';
import { runInstallPlan, INTENTS, FRAMEWORKS, PACKAGE_MANAGERS } from '../src/tools/install-plan.js';
import { runExample, PROFILES } from '../src/tools/example.js';
import { IOS_EXTRAS_APIS, runIOSExtrasGuide } from '../src/tools/ios-extras-guide.js';

describe('offline starter contract', () => {
  it('no generated starter needs an external script, attribution URL or package import', () => {
    const outputs = [
      ...PROFILES.map(profile => runExample({ profile })),
      ...IOS_EXTRAS_APIS.map(api => runIOSExtrasGuide({ api })),
      ...INTENTS.map(intent => runInstallPlan({ intent })),
      ...FRAMEWORKS.flatMap(framework => PACKAGE_MANAGERS.map(package_manager =>
        runInstallPlan({ framework, package_manager, include_ios_extras: true }))),
    ];
    for (const output of outputs) {
      // A caller asking about CDN can receive the host in prose. No URL, loader or dependency
      // belongs in the plan or generated HTML, even for that caller.
      const serialized = JSON.stringify(output);
      expect(serialized).not.toMatch(/<script[^>]+src=|\/\/cdn\.beacio\.com|beacio_attr|attribution_token|@beacio\/core/);
      const starter = 'steps' in output ? [output.code_snippet, output.actions] : output;
      expect(JSON.stringify(starter)).not.toContain('cdn.beacio.com');
    }
    expect(JSON.stringify(runInstallPlan())).not.toContain('cdn.beacio.com');
    expect(runInstallPlan()).toEqual(runInstallPlan());
  });
});
