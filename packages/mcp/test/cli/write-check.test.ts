import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkProject } from '../../src/cli/commands/check.js';
import { curtainPage } from '../../src/tools/curtain-page.js';
import { runVerifyIntegration } from '../../src/tools/verify-integration.js';

const cli = join(import.meta.dirname, '../../dist/cli/index.js');
const { code, html } = curtainPage('switchbot-curtain');
const marker = "const BEACIO_CURTAIN_EXAMPLE = 'switchbot-curtain';";
const unmarked = code.replace(marker, '').replace('BEACIO_CURTAIN_EXAMPLE', "'switchbot-curtain'");
const lostGuard = unmarked.replace('s.allowed && allow.checked', 'true');
const wrong = unmarked.replace("getCharacteristic('cba20002", "getCharacteristic('cba20003");
const renamed = code
  .replaceAll(/\bexchange\b/g, 'sendFrame').replaceAll(/\bmove\b(?=\()/g, 'actuate')
  .replaceAll(/\breadStatus\b/g, 'poll').replaceAll(/\brequireState\b/g, 'ensure')
  .replaceAll(/\bs\b/g, 'connection').replaceAll(/\bkind\b/g, 'operation')
  .replaceAll(/\bstate\b/g, 'reading').replaceAll(/\btx\b/g, 'writer').replaceAll(/\brx\b/g, 'reader')
  .replaceAll(/\ballowed\b/g, 'permitted').replaceAll(/\ballow\b(?!')/g, 'consent');

const choose = `const device = await navigator.bluetooth.requestDevice({
  acceptAllDevices:true, optionalServices:['cba20d00-224d-11e6-9fb8-0002a5d5c51b']
});
const server = await device.gatt.connect();
const service = await server.getPrimaryService('cba20d00-224d-11e6-9fb8-0002a5d5c51b');
const channel = await service.getCharacteristic('cba20002-224d-11e6-9fb8-0002a5d5c51b');`;
const plug = choose + `
const command = new Uint8Array([0x57,0x0f,0x50,1,1,0]);
await channel.writeValueWithResponse(command);`;

function line(source: string, snippet: string) {
  expect(source).toContain(snippet);
  return source.slice(0, source.indexOf(snippet)).split('\n').length;
}

describe('BLE source checks across a browser entry', () => {
  let root: string;
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'beacio-write-')); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });
  function page(script: string, inline = '') {
    writeFileSync(join(root, 'index.html'), `<script>${inline}</script><script type="module" src="./app.js"></script>`);
    writeFileSync(join(root, 'app.js'), script);
    return checkProject(root);
  }

  it('follows renamed bindings and treats a separate marker as a hint', () => {
    const expected = { operations: ['curtain', 'central'], findings: [] };
    expect(page(renamed)).toEqual(expected);
    expect(page(renamed.replace(marker, ''), marker)).toEqual(expected);
    expect(page(unmarked)).toEqual(expected);
    expect(runVerifyIntegration({ source: html.replace(code, renamed) })).toMatchObject(expected);
  });

  it('checks a shared service without assigning another device the curtain protocol', () => {
    expect(page(plug)).toMatchObject({
      operations: ['central'],
      findings: [{ path: 'app.js', code: 'unguarded_write', severity: 'review', line: line(plug, 'await channel') }],
    });
    writeFileSync(join(root, 'unused.js'), unmarked);
    expect(page(plug).operations).toEqual(['central']);
  });

  it('keeps other device profiles separate even on a page using the curtain', () => {
    writeFileSync(join(root, 'index.html'), '<script type="module" src="lights.js"></script><script type="module" src="motor.js"></script>');
    writeFileSync(join(root, 'lights.js'), "const profile = 'switchbot-plug-mini-us';\n" + plug);
    writeFileSync(join(root, 'motor.js'), unmarked);
    expect(checkProject(root).findings).toMatchObject([{ path: 'lights.js', code: 'unguarded_write' }]);
  });

  it('keeps an isolated write under review without inferring central support', () => {
    expect(page('channel.writeValueWithResponse(command);')).toMatchObject({
      operations: [], findings: [{ path: 'app.js', code: 'unguarded_write', severity: 'review', line: 1 }],
    });
  });

  it('reports the write and wrong UUID where they occur in an unmarked linked page', () => {
    expect(page(lostGuard).findings).toContainEqual(expect.objectContaining({
      path: 'app.js', code: 'curtain_consent', severity: 'review', line: line(lostGuard, 's.tx.writeValueWithResponse('),
    }));
    expect(page(wrong).findings).toContainEqual(expect.objectContaining({
      path: 'app.js', code: 'curtain_gatt', severity: 'error', line: line(wrong, 's.tx = await'),
    }));
  });

  it('uses the linked profile and does not infer a curtain from shared UUIDs alone', () => {
    const wrongTarget = choose.replace("getCharacteristic('cba20002", "getCharacteristic('cba20003")
      + '\nawait channel.writeValueWithResponse(packet);';
    expect(page(wrongTarget, marker).findings).toContainEqual(expect.objectContaining({
      path: 'app.js', code: 'curtain_gatt', severity: 'error', line: line(wrongTarget, 'const channel'),
    }));
    expect(page(wrongTarget).operations).toEqual(['central']);
    expect(page(plug, marker.replace('switchbot-curtain', 'custom')).operations).toEqual(['central']);
  });

  it.runIf(existsSync(cli))('prints codes and lines through the built CLI and routes reviews to the agent', () => {
    const run = (json = true, status = 0) => {
      const result = spawnSync(process.execPath, [cli, 'check', ...(json ? ['--json'] : [])], { cwd: root, encoding: 'utf8', timeout: 15_000 });
      expect(result.status, result.stderr).toBe(status);
      return result.stdout;
    };
    page(lostGuard);
    expect(run(false)).toMatch(/\[review\].*app\.js:\d+.*curtain_consent.*[Cc]urtain protocol checks: not established/);
    expect(JSON.parse(run())).toMatchObject({ status: 'review', next: { action: 'review_findings' } });
    page(wrong);
    expect(JSON.parse(run(true, 1))).toMatchObject({ status: 'issues_found', findings: [
      expect.objectContaining({ code: 'curtain_gatt', severity: 'error', path: 'app.js', line: line(wrong, 's.tx = await') }),
    ] });
    page(plug);
    expect(JSON.parse(run())).toMatchObject({ status: 'review', findings: [
      { code: 'unguarded_write', line: line(plug, 'await channel'), fix: expect.stringContaining('createWriteSession') },
    ] });
    page(`import { createWriteSession } from '@beacio/core/devices';
      ${choose}
      const session = createWriteSession({ device, profile: 'switchbot-plug-mini' });
      const packet = new Uint8Array([0x57,0x0f,0x50,1,1,0]);
      if (confirm('Turn the selected plug off?')) {
        session.grant(['power']);
        await session.send('power', packet, channel);
      }`);
    expect(JSON.parse(run())).toMatchObject({ status: 'static_only', findings: [] });
  }, 30_000);
});

it.each([
  ['missing guard', lostGuard, 'curtain_consent'],
  ['extra write labelled as a query', unmarked.replace('await inspect(s);', "await exchange(s, 'info', [0x57,15,69,1,5,255,90]); await inspect(s);"), 'curtain_consent'],
  ['unawaited assertion', unmarked.replace('function requireState(', 'async function requireState('), 'curtain_consent'],
  ['unresolved writer', unmarked.replace('s.tx.writeValueWithResponse(', 's.tx.customSend('), 'curtain_consent'],
  ['inert assertion', unmarked.replace('if (!ok) throw new CurtainError(message);', 'return ok;'), 'curtain_consent'],
  ['shadowed guard', unmarked.replace('function exchange(s, kind, packet) {', 'function exchange(s, kind, packet) { const requireState = () => {};'), 'curtain_consent'],
  ['unrelated result', unmarked.replace("return exchange(s, 'status',", "return fake(s, 'status',"), 'curtain_readback'],
  ['unchecked status', unmarked.replace('!state.motion && state.position === position', 'true'), 'curtain_readback'],
  ['uncertain UUID', unmarked.replace(/getCharacteristic\('cba20002[^)]+\)/, 'getCharacteristic(runtimeId)'), 'curtain_gatt'],
])('returns review with a line for %s', (_description, source, code) => {
  const result = runVerifyIntegration({ source });
  expect(result.status).toBe('review');
  expect(result.findings).toContainEqual(expect.objectContaining({ code, severity: 'review', line: expect.any(Number) }));
});

it.each([
  ['writeValue', 'if (confirm("Send?")) await channel.writeValue(command);', true],
  ['early return', 'if (!window.confirm("Send?")) return; await channel.writeValueWithoutResponse(command);', true],
  ['short circuit', 'confirm("Send?") && await channel.writeValue(command);', true],
  ['repeated write', 'if (confirm("Send?")) for (const packet of data) channel.writeValue(packet);', false],
  ['unused prompt', 'confirm("Send?"); await channel.writeValueWithResponse(command);', false],
  ['shadowed prompt', 'const confirm = () => true; if (confirm()) await channel.writeValue(command);', false],
  ['sibling guard', 'if (ok) { if (!confirm("Send?")) return; } channel.writeValue(command);', false],
  ['optional call', 'await channel?.["writeValueWithResponse"]?.(command);', false],
  ['deferred write', 'if (confirm("Send?")) setTimeout(() => channel.writeValue(command), 500);', false],
] as const)('checks a %s in the handler that sends the command', (_description, body, guarded) => {
  const result = runVerifyIntegration({ source: choose + '\nasync function send() { ' + body + ' }' });
  expect(result.findings.map(issue => issue.code)).toEqual(guarded ? [] : ['unguarded_write']);
});

it('inspects direct writes even without a chooser and ignores lookalike text', () => {
  expect(runVerifyIntegration({ source: "channel.writeValueWithResponse(command);" }).findings).toMatchObject([
    { code: 'unguarded_write', severity: 'review', line: 1 },
  ]);
  expect(runVerifyIntegration({ source: choose + '\n// channel.writeValue(data)' }).findings).toEqual([]);
});

it('uses the characteristic binding and rejects incorrect UUIDs even if neither ID still matches', () => {
  const source = unmarked.replaceAll('cba20002', 'cba20009').replaceAll('cba20003', 'cba20008');
  expect(runVerifyIntegration({ source })).toMatchObject({
    status: 'issues_found', findings: [{ code: 'curtain_gatt', line: line(source, 's.tx = await') }],
  });
});

it('reports incorrect SDK channel constants resolved via imported aliases', () => {
  const source = "import { SWITCHBOT_GATT as ids } from '@beacio/core/devices';\n"
    + unmarked.replace(/getCharacteristic\('cba20002[^)]+\)/, 'getCharacteristic(ids.notify)');
  expect(runVerifyIntegration({ source })).toMatchObject({
    status: 'issues_found', findings: [{ code: 'curtain_gatt', severity: 'error' }],
  });
});
