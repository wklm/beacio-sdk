import { describe, expect, it } from 'vitest';
import { parse } from '@babel/parser';
import excluded from '../src/data/excluded-services.json' with { type: 'json' };
import { runPatchExistingApp } from '../src/tools/patch-existing-app.js';
import { runVerifyIntegration } from '../src/tools/verify-integration.js';

const custom = 'b6ade327-be4c-42ad-a8c0-ff239ead4d18';
const app = (options: string, service = JSON.stringify(custom)) => `
async function choose() {
  const d = await navigator.bluetooth.requestDevice(${options});
  const g = await d.gatt.connect();
  const s = await g.getPrimaryService(${service});
  return s;
}`;

function apply(source: string, js_path = 'main.js') {
  const { files_to_edit } = runPatchExistingApp({ entry_js: source, js_path });
  for (const edit of files_to_edit) {
    expect(edit.path).toBe(js_path);
    expect(source.slice(edit.start, edit.end)).toBe(edit.find);
    source = source.slice(0, edit.start) + edit.insert + source.slice(edit.end);
  }
  expect(runPatchExistingApp({ entry_js: source, js_path }).files_to_edit).toEqual([]);
  return source;
}

describe('minimal code-aware grants', () => {
  it('fills an empty grants array once', () => {
    const source = app('{acceptAllDevices: true, optionalServices: []}');
    expect(apply(source)).toContain(`optionalServices: ["${custom}"]`);
  });

  it('leaves a compatible custom service untouched with zero package or HTML edits', () => {
    const source = app(`{filters: [{services: ['${custom}']}]}`);
    const plan = runPatchExistingApp({ entry_html: '<html></html>', html_path: 'index.html', entry_js: source, js_path: 'src/peer.js' });
    expect(plan.files_to_edit).toEqual([]);
    expect(plan.findings).toEqual([]);
  });

  it('preserves grants and comments when adding only the missing custom service', () => {
    const source = app(`{filters: [{namePrefix: 'Test'}], optionalServices: ['battery_service', /* keep */]}`);
    const after = apply(source);
    expect(after).toContain(`optionalServices: ["${custom}", 'battery_service', /* keep */]`);
    expect(after).toContain("namePrefix: 'Test'");
    expect(runVerifyIntegration({ source: after }).status).toBe('static_only');
  });

  it('refuses excluded UUIDs in grants and service lookups, including aliases', () => {
    expect(excluded).toContain('00001812-0000-1000-8000-00805f9b34fb');
    for (const id of [...excluded.map(uuid => JSON.stringify(uuid)), '0x1812']) {
      const source = app(`{filters: [{namePrefix: 'Test'}]}`, id);
      expect(apply(source)).toBe(source);
      expect(runVerifyIntegration({ source }).findings[0].code).toBe('blocked_service');
      const granted = app(`{acceptAllDevices: true, optionalServices:[${id}]}`);
      expect(runVerifyIntegration({ source: granted }).findings[0].code).toBe('blocked_service');
    }
  });

  it('reports a missing grant through an alias without changing its source', () => {
    const source = 'const bt = navigator.bluetooth;' + app('{acceptAllDevices:true}').replace('navigator.bluetooth', 'bt');
    expect(runVerifyIntegration({ source }).findings.map(f => f.code)).toEqual(['missing_grant']);
    expect(apply(source)).toBe(source);
  });

  it('leaves scripts with shadowed browser globals or shared options alone', () => {
    const source = app("{filters:[{namePrefix:'Test'}]}").replace('choose()', 'choose(navigator)');
    expect(apply(source)).toBe(source);
    const shared = "const options = {filters:[{name:'Tag'}]};" + app('options');
    expect(apply(shared)).toBe(shared);
  });

  it('preserves a third-party notice in a different flow', () => {
    const unrelated = "function help(){if(!navigator.bluetooth) alert('Web BLE browser');}";
    const before = unrelated + app("{acceptAllDevices:true}");
    expect(apply(before).startsWith(unrelated)).toBe(true);
  });

  it('recognizes SIG aliases without adding redundant grants', () => {
    const source = app("{filters: [{services: ['heart_rate']}]}", '0x180d');
    expect(apply(source)).toBe(source);
  });

  it('changes executable inline script only, preserving templates, data blocks and script-looking comments', () => {
    const code = app("{filters:[{name:'Tag'}]}");
    const inert = `<!-- <script>${code}</script> --><script type="application/json">${code}</script><template><script>${code}</script></template>`;
    const html = inert + '<script type="module">' + code + '</script>';
    const after = apply(html, 'index.html');
    expect(after.startsWith(inert)).toBe(true);
    expect(after.split('optionalServices')).toHaveLength(2);
  });

  it('keeps comments, braces, regexes, strings and unrelated capability notices intact', () => {
    const unchanged = `// } optionalServices
      const str = "}";
      const re = /}/;
      if (!otherCapability) alert("For another use see Bluefy");`;
    const js = app("{filters:[{name:'Tag'}]}").replace('const d', unchanged + 'const d');
    const after = apply(js);
    expect(after).toContain(unchanged);
    expect(after).toContain('optionalServices');
    expect(() => parse(after)).not.toThrow();
  });

  it.each([
    app("{filters:[{name:'Tag'}]}", 'deviceSpecific.uuid'),
    app('options'),
    app("{filters:[{name:'Tag'}], ...options}"),
    app("{filters:[{name:'Tag'}], optionalServices: existing}"),
    app("{filters:[{name:'Tag'}]}").replace('g.getPrimaryService', 'other.getPrimaryService'),
    app("{filters:[{name:'Tag'}]}") + '\nnavigator.bluetooth.requestDevice({acceptAllDevices:true})',
    app("{acceptAllDevices:true, filters:[{name:'Tag'}]}"),
    "const hint = 'navigator.bluetooth.requestDevice({})';",
    'navigator.bluetooth.requestDevice({ ',
  ])('refuses to infer or broaden an ambiguous grant %#', source => {
    expect(runPatchExistingApp({ entry_js: source, js_path: 'app.ts' }).files_to_edit).toEqual([]);
  });

  it.each(['../outside.js', '/abs/main.js', 'src/../../outside.js', String.raw`C:\outside.js`])('refuses an unsafe path %s', js_path => {
    expect(() => runPatchExistingApp({ entry_js: app('{acceptAllDevices:true}'), js_path })).toThrow();
  });
});
