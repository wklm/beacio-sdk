import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, it } from 'vitest';
import { checkedSkill, skillFiles } from '../src/resources/skill.js';
import { curtainModels } from '../src/tools/curtain-page.js';
import { exampleOutput, runExample } from '../src/tools/example.js';
import { verifyOutput } from '../src/tools/verify-integration.js';

const root = join(import.meta.dirname, '..');
const entry = join(root, 'dist/cli.js');
const manifest = join(root, '../skill/mcp-skill.json');

function fixture() {
  const files = Object.fromEntries(skillFiles.map(path => [path, 'Demo · ' + path]));
  const resources = skillFiles.map(path => ({
    uri: 'skill://web-bluetooth-device-app/' + path,
    size: Buffer.byteLength(files[path]),
    digest: 'sha256:' + createHash('sha256').update(files[path]).digest('hex'),
  }));
  return {
    files, manifest: {
      uri: resources[0].uri, resources,
      frontmatter: { name: 'web-bluetooth-device-app', description: 'Demo' },
    },
  };
}

it('serves exactly the declared skill text and rejects digest, byte count and URI drift', () => {
  expect(checkedSkill(fixture())).toHaveLength(skillFiles.length);
  const mismatch = fixture();
  mismatch.files['SKILL.md'] += '!';
  expect(() => checkedSkill(mismatch)).toThrow('Invalid bundled skill');
  const short = fixture();
  short.manifest.resources[1].size--;
  expect(() => checkedSkill(short)).toThrow('Invalid bundled skill');
  const traversal = fixture();
  traversal.manifest.resources[1].uri = 'skill://web-bluetooth-device-app/../../other';
  expect(() => checkedSkill(traversal)).toThrow('Invalid bundled skill');
});

it.runIf(existsSync(entry))('starts the built stdio binary and reads the shipped resources', async () => {
  const client = new Client({ name: 'stdio-test', version: '1' });
  const transport = new StdioClientTransport({
    command: process.execPath, args: [entry, '--consumer', '--read-only'], cwd: root,
  });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(10);
    for (const [profile, api] of [['peripheral-chat', 'peripheral'], ['beacon', 'beacons']] as const) {
      const { peer_test } = runExample({ profile });
      expect(peer_test).toBeDefined();
      const plan = await client.callTool({ name: 'beacio_install_plan', arguments: { intent: api } });
      expect(plan.structuredContent).toMatchObject({ intent: api, peer_test });
      const guide = await client.callTool({ name: 'beacio_ios_extras_guide', arguments: { api } });
      expect(guide.structuredContent).toMatchObject({ peer_test });
      const example = await client.callTool({ name: 'beacio_example', arguments: { profile } });
      expect(example.structuredContent).toMatchObject({ peer_test });
      const { html } = exampleOutput.parse(example.structuredContent);
      const check = await client.callTool({
        name: 'beacio_verify_integration', arguments: { source: html, format: 'html' },
      });
      const report = verifyOutput.parse(check.structuredContent);
      expect(report.status).toBe('static_only');
      expect(report.checks[0].command).toBe('beacio check --json');
      if (api === 'peripheral') {
        expect(report.peripheral_checks).toMatchObject({
          status: 'not_run',
          when_requested: { notify: { receiver: 'subscribed_central', evidence: 'expected_bytes' } },
        });
      } else {
        expect(report).not.toHaveProperty('peripheral_checks');
      }
    }
    for (const profile of curtainModels) {
      const example = await client.callTool({ name: 'beacio_example', arguments: { profile } });
      const { html } = exampleOutput.parse(example.structuredContent);
      expect(example.structuredContent).toEqual(runExample({ profile }));
      const check = await client.callTool({
        name: 'beacio_verify_integration', arguments: { source: html, format: 'html' },
      });
      expect(check.structuredContent).toMatchObject({
        status: 'static_only', operations: ['curtain', 'central'], findings: [],
      });
    }
    const page = runExample({ profile: 'switchbot-curtain' }).html.replaceAll('BEACIO_CURTAIN_EXAMPLE', 'selectedProfile');
    for (const [source, code, severity] of [
      [page.replace('s.allowed && allow.checked', 'true'), 'curtain_consent', 'review'],
      [page.replace("getCharacteristic('cba20002", "getCharacteristic('cba20003"), 'curtain_gatt', 'error'],
      ['channel.writeValueWithResponse(command)', 'unguarded_write', 'review'],
    ] as const) {
      const result = await client.callTool({ name: 'beacio_verify_integration', arguments: { source } });
      const report = verifyOutput.parse(result.structuredContent);
      expect(report.status).toBe(severity === 'error' ? 'issues_found' : 'review');
      expect(report.findings).toContainEqual(expect.objectContaining({ code, severity, line: expect.any(Number) }));
    }
    const { resources } = await client.listResources();
    expect(resources.map(r => r.uri)).toContain('beacio://docs/quickstart');
    for (const uri of ['beacio://docs/api', 'beacio://profiles', 'beacio://uuids', 'beacio://schema']) {
      const { contents } = await client.readResource({ uri });
      expect(contents[0]).toMatchObject({ uri, text: expect.stringContaining('Web Bluetooth blocks serial number reads (0x2A25)') });
    }
    if (existsSync(manifest)) {
      for (const path of skillFiles) {
        const uri = 'beacio://skills/web-bluetooth-device-app/' + path;
        expect(resources.map(r => r.uri)).toContain(uri);
        const { contents } = await client.readResource({ uri });
        const source = join(dirname(manifest), 'skills/web-bluetooth-device-app', path);
        expect(contents[0]).toMatchObject({ uri, text: readFileSync(source, 'utf8') });
      }
    }
    await expect(client.readResource({ uri: 'beacio://skills/web-bluetooth-device-app/unknown.md' })).rejects.toThrow();
  } finally { await client.close(); }
}, 30_000);
