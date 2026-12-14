import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { ALL_TOOLS } from '../src/tool-registry.js';
import { errorCatalog, failureSchema } from '../src/errors.js';

const bin = join(import.meta.dirname, '../dist/cli.js');
const privateValue = 'private-input-must-stay-local';

it('keeps source-taking tools in the local set', () => {
  expect(ALL_TOOLS.filter(tool => tool.acceptsUserSource).map(tool => tool.name).sort()).toEqual([
    'beacio_patch_existing_app', 'beacio_verify_integration',
  ]);
  for (const tool of ALL_TOOLS) {
    const source = Object.keys(tool.inputSchema).some(key => ['source', 'entry_js', 'entry_html'].includes(key));
    expect(tool.acceptsUserSource, tool.name).toBe(source);
    if (source || tool.readsWorkspace) {expect(tool.isLocalOnly, tool.name).toBe(true);}
  }
});

it.runIf(existsSync(bin))('advertises typed outcomes and returns sanitized errors through real stdio', async () => {
  const client = new Client({ name: 'contract', version: '1' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [bin, '--developer'] });
  const catalog = errorCatalog();
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    for (const entry of ALL_TOOLS) {
      const tool = tools.find(t => t.name === entry.name);
      expect(tool?.annotations).toMatchObject({
        readOnlyHint: true, destructiveHint: false,
        openWorldHint: ['beacio_dev_list_structure', 'beacio_dev_best_practices'].includes(entry.name),
      });
      const { anyOf } = z.object({
        anyOf: z.array(z.object({ required: z.array(z.string()) })),
      }).parse(tool?.outputSchema);
      expect(anyOf[1].required).toEqual(['code', 'message', 'retry', 'docs_url']);
    }
    const invalid: Array<[string, Record<string, unknown>, string]> = [
      ['beacio_patch_existing_app', { entry_js: privateValue }, 'invalid_arguments'],
      ['beacio_verify_integration', { source: privateValue, format: privateValue }, 'invalid_arguments'],
      ['beacio_example', { profile: privateValue }, 'invalid_arguments'],
      ['beacio_example', { profile: 'custom', [privateValue]: true }, 'invalid_arguments'],
      ['beacio_report_draft', { message: privateValue }, 'invalid_arguments'],
      ['beacio_spec_citation', { method: privateValue }, 'unsupported_method'],
      ['beacio_prepare_registration_request', { origin: 'https://example.com/?' + privateValue }, 'invalid_origin'],
    ];
    for (const [name, args, code] of invalid) {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).not.toContain(privateValue);
      const error = failureSchema.parse(result.structuredContent);
      expect(error.code).toBe(code);
      expect(error.retry).toBe('after-change');
      expect(catalog.find(row => row.code === code)?.docs_url).toBe(error.docs_url);
      expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(error) }]);
    }
    const corrected = await client.callTool({ name: 'beacio_example', arguments: { profile: 'custom' } });
    expect(corrected.isError).toBeFalsy();
    expect(corrected.structuredContent).toHaveProperty('html');
  } finally {await client.close();}
}, 25_000);
