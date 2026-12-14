import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../src/server.js';
import { FRAMEWORKS, INTENTS, runInstallPlan } from '../src/tools/install-plan.js';
import { runVerifyIntegration } from '../src/tools/verify-integration.js';
import { runExample } from '../src/tools/example.js';

describe('the SDK README rule fixture', () => {
  function fixture() {
    const root = join(import.meta.dirname, '../../..');
    const source = join(root, 'sdk-public/README.md');
    const text = readFileSync(existsSync(source) ? source : join(root, 'README.md'), 'utf8');
    const code = text.split('## Offer a rule\n')[1].split('```js\n')[1].split('```')[0];
    const controller = new AbortController();
    const device = { id: 'fixture', gatt: { connected: true } };
    const service = { device };
    const session = { device, trigger: { service }, reply: { service }, signal: controller.signal };
    const offer: { disabled: boolean; onclick: (() => Promise<void>) | null } = { disabled: true, onclick: null };
    const output = { textContent: '' };
    const request = vi.fn<(options: unknown) => Promise<{ rule?: EventTarget }>>();
    const window = { beacioIOS: { backgroundSync: { requestBackgroundConnection: request } } };
    runInNewContext(code + '\nbindTestRule(session, offer, output)', { session, offer, output, window });
    expect(request).not.toHaveBeenCalled();
    expect(offer.disabled).toBe(false);
    return { session, offer, output, request, controller };
  }

  it('requires a new tap after gesture loss and shows the initial and subsequent answers independently of activity', async () => {
    const { offer, output, request, controller } = fixture();
    const rule = Object.assign(new EventTarget(), { state: 'denied', active: true });
    request.mockRejectedValueOnce({ name: 'SecurityError' }).mockResolvedValueOnce({ rule });
    await offer.onclick!();
    expect(request).toHaveBeenCalledTimes(1);
    expect(output.textContent).toContain('tap Offer again');
    expect(offer.disabled).toBe(false);
    await offer.onclick!();
    expect(request).toHaveBeenCalledTimes(2);
    expect(output.textContent).toMatch(/denied.*rule is active/);
    rule.state = 'granted';
    rule.active = false;
    rule.dispatchEvent(new Event('change'));
    expect(output.textContent).toMatch(/granted.*Inactive/);
    controller.abort();
    rule.dispatchEvent(new Event('change'));
    expect(output.textContent).toMatch(/Check.*beacio/);
    expect(offer.onclick).toBeNull();
  });

  it('ignores a late response from a previous connection', async () => {
    const { offer, output, request, controller } = fixture();
    request.mockResolvedValueOnce({ rule: new EventTarget() });
    const pending = offer.onclick!();
    controller.abort();
    output.textContent = 'New session';
    await pending;
    expect(output.textContent).toBe('New session');
    expect(offer.onclick).toBeNull();
  });

  it('rechecks the connection and handles, and leaves an unknown outcome for review', async () => {
    const { session, offer, output, request } = fixture();
    session.trigger = { service: session.trigger.service };
    await offer.onclick!();
    expect(request).not.toHaveBeenCalled();
    expect(output.textContent).toMatch(/Check.*beacio/);
    const lost = fixture();
    lost.session.device.gatt.connected = false;
    await lost.offer.onclick!();
    expect(lost.request).not.toHaveBeenCalled();
    const missing = fixture();
    missing.request.mockResolvedValueOnce({});
    await missing.offer.onclick!();
    expect(missing.offer.disabled).toBe(true);
    expect(missing.output.textContent).toMatch(/Check.*beacio/);
  });
});

describe('agent onboarding', () => {
  for (const framework of FRAMEWORKS) {
    it(`generates deterministic ${framework} apps with no token or tracking URL`, () => {
      for (const intent of INTENTS) {
        const input = { framework, intent, package_manager: 'cdn' } as const;
        const plan = runInstallPlan(input);
        expect(runInstallPlan(input)).toEqual(plan);
        expect(plan).not.toHaveProperty('attribution_token');
        expect(JSON.stringify(plan)).not.toMatch(/beacio_attr|beacio_\d{6}_|beacon\.beacio\.com/i);
      }
    });
  }
  it('distinguishes a foreground scan from a companion beacon alert', () => {
    const plan = runInstallPlan({ intent: 'nearby' });
    const scan = plan.actions.files_to_edit[0].insert;
    expect(plan.capabilities[0]).toMatchObject({ api: 'scan', method: 'navigator.bluetooth.requestLEScan' });
    expect(plan.steps.join(' ')).toContain('Foreground scans need no website pass');
    const alerts = runInstallPlan({ intent: 'beacons' });
    expect(alerts.capabilities[0]).toMatchObject({ api: 'beacons', method: 'registerBeaconScanning' });
    const beacon = alerts.actions.files_to_edit[0].insert;
    expect(runVerifyIntegration({ source: beacon, intent: 'nearby' }).findings).toContainEqual(expect.objectContaining({ code: 'unsupported_role' }));
    expect(runVerifyIntegration({ source: scan, intent: 'beacons' }).findings).toContainEqual(expect.objectContaining({ code: 'unsupported_role' }));
    expect(runVerifyIntegration({ source: scan }).operations).toEqual(['scan']);
    expect(runVerifyIntegration({ source: runExample({ profile: 'beacon' }).html }).operations).toEqual(['beacons']);
  });
  it('returns a useful first answer and verified wire resources with no runtime fetch', async () => {
    const server = buildServer();
    const client = new Client({ name: 'local-test', version: '1' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Offline'));
    try {
      await server.connect(serverSide);
      await client.connect(clientSide);
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(10);
      const calls = [
        ['beacio_install_plan', {}],
        ['beacio_detect_ios_support', {}],
        ['beacio_prepare_registration_request', { origin: 'https://app.example' }],
        ['beacio_report_draft', { stage: 'connect', error_code: 'CONNECTION_TIMEOUT' }],
        ['beacio_spec_citation', { method: 'navigator.bluetooth.requestDevice' }],
        ['beacio_troubleshoot', { topic: 'device-disconnects' }],
        ['beacio_example', { profile: 'custom' }],
        ['beacio_ios_extras_guide', { api: 'backgroundSync' }],
        ['beacio_ios_extras_guide', { api: 'programs' }],
        ['beacio_verify_integration', { source: 'navigator.bluetooth.requestDevice({filters:[]})' }],
        ['beacio_patch_existing_app', { js_path: 'app.js', entry_js: 'navigator.bluetooth.requestDevice({acceptAllDevices:true})' }],
      ] as const;
      for (const [name, args] of calls) {
        const tool = tools.find(t => t.name === name);
        expect(tool?.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
        expect(tool?.outputSchema?.type).toBe('object');
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError).toBeFalsy();
        const text = (result.content as Array<{ text: string }>)[0].text;
        expect(result.structuredContent).toEqual(JSON.parse(text));
        if (name === 'beacio_install_plan') {expect(result.structuredContent).toEqual(runInstallPlan());}
        if (name === 'beacio_ios_extras_guide' && args.api === 'backgroundSync') {
          expect(result.structuredContent).toMatchObject({
            rule: { option_type: 'BackgroundRuleInit', requires_gesture: true, requires_separate_consent: true, automatic_retry: false },
          });
        }
      }
      const { resources } = await client.listResources();
      expect(resources.length).toBeGreaterThanOrEqual(7);
      for (const { uri } of resources) {
        expect(uri.startsWith('beacio://')).toBe(true);
        const { contents } = await client.readResource({ uri });
        expect(contents[0].uri).toBe(uri);
        const text = 'text' in contents[0] && contents[0].text;
        if (uri === 'beacio://profiles') {
          expect(text).toContain('beacio devices <id>');
          expect(text).toContain('nordic-uart');
          expect(text).toContain('switchbot-blind-tilt');
        }
        if (uri === 'beacio://uuids') {
          expect(text).toContain("device.read('battery_service', 'battery_level')");
          expect(text).toContain("device.subscribe('heart_rate', 'heart_rate_measurement',");
          expect(text).not.toContain("device.read('heart_rate', 'heart_rate_measurement')");
        }
        if (uri === 'beacio://docs/api') {
          expect(text).toContain("device.on('disconnected', fn): () => void");
          expect(text).toMatch(/before Stop.*getRegistrations\(\).*createdAt.*rule.*unregister\(\).*verify removal/is);
          expect(text).not.toContain("saved registration's unregister()");
        }
        if (uri === 'beacio://docs/quickstart') {expect('text' in contents[0] && contents[0].text).toContain('navigator.bluetooth.requestDevice');}
      }
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
      await client.close();
      await server.close();
    }
  });

  it.each(INTENTS)('pairs a %s suggestion with actual role-specific source', intent => {
    const plan = runInstallPlan({ intent });
    const source = plan.actions.files_to_edit[0]?.insert ?? plan.code_snippet;
    const analysis = runVerifyIntegration({ source, intent });
    expect(analysis.findings.filter(f => f.severity === 'error')).toEqual([]);
    if (intent === 'peripheral' || intent === 'nearby' || intent === 'beacons') {expect(source).not.toContain('requestDevice');}
  });
});

it('publishes valid developer schemas alongside the consumer tools', async () => {
  const server = buildServer({ flags: { mode: 'developer', readOnly: true, localOnly: false, experimentalTools: [] } });
  const client = new Client({ name: 'local-developer', version: '1' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverSide);
    await client.connect(clientSide);
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(14);
    for (const tool of tools) {expect(tool.outputSchema?.type).toBe('object');}
    const result = await client.callTool({ name: 'beacio_dev_list_structure', arguments: { depth: 1 } });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ depth: 1 });
  } finally {
    await client.close();
    await server.close();
  }
});
