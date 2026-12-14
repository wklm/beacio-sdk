import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ALL_TOOLS } from '../src/tool-registry.js';
import { CHANGELOG_TEXT } from '../src/resources/changelog.js';
import { registerResources } from '../src/resources/index.js';

// AIDEV-NOTE: Regression guard for the docs-drift bug where README.md and
// resources/index.ts listed only 6 of the 11 registered tools. These tests
// assert the documented tool names stay in sync with ALL_TOOLS so the lists
// cannot silently drift again.

const PKG_ROOT = join(import.meta.dirname, '..');
const TOOL_NAME_RE = /beacio_[a-z0-9_]+/g;
// Attribution tokens keep the legacy `beacio_` prefix (e.g. beacio_202604_mcp_xxxx)
// and are not tool names — exclude them from the documented-name extraction.
const ATTRIBUTION_TOKEN_RE = /^beacio_\d{6}_mcp_/;

const REGISTERED_TOOL_NAMES = ALL_TOOLS.map((t) => t.name).sort();

function toolNamesIn(text: string): Array<string> {
  const found = new Set(
    (text.match(TOOL_NAME_RE) ?? []).filter((name) => !ATTRIBUTION_TOKEN_RE.test(name)),
  );
  return [...found].sort();
}

function documentedToolNames(relativePath: string): Array<string> {
  return toolNamesIn(readFileSync(join(PKG_ROOT, relativePath), 'utf8'));
}

/** The text each registered resource serves, read through its handler as an agent reads it. */
async function servedResourceTexts(): Promise<Array<{ name: string; text: string }>> {
  const server = new McpServer({ name: 'test', version: '0.0.0' });
  registerResources(server);
  const registry = (server as unknown as {
    _registeredResources: Record<string, { name: string; readCallback: () => Promise<unknown> }>;
  })._registeredResources;
  const served: Array<{ name: string; text: string }> = [];
  for (const resource of Object.values(registry)) {
    const result = (await resource.readCallback()) as { contents: Array<{ text?: string }> };
    served.push({ name: resource.name, text: result.contents.map((c) => c.text ?? '').join('\n') });
  }
  return served;
}

describe('documented tool lists stay in sync with ALL_TOOLS', () => {
  it('sanity: there are 14 registered tools (10 consumer + 4 developer)', () => {
    expect(REGISTERED_TOOL_NAMES.length).toBe(14);
    expect(ALL_TOOLS.filter((t) => t.mode === 'consumer').length).toBe(10);
    expect(ALL_TOOLS.filter((t) => t.mode === 'developer').length).toBe(4);
  });

  it('README.md documents exactly every registered tool', () => {
    expect(documentedToolNames('README.md')).toEqual(REGISTERED_TOOL_NAMES);
  });

  it('AGENTS.md documents exactly every registered tool', () => {
    expect(documentedToolNames('AGENTS.md')).toEqual(REGISTERED_TOOL_NAMES);
  });

  it('the changelog resource text documents exactly every registered tool', () => {
    expect(toolNamesIn(CHANGELOG_TEXT)).toEqual(REGISTERED_TOOL_NAMES);
  });

  it('every served resource names only registered tools', async () => {
    const served = await servedResourceTexts();
    expect(served.length).toBeGreaterThanOrEqual(7);
    for (const { name, text } of served) {
      const unknown = toolNamesIn(text).filter((tool) => !REGISTERED_TOOL_NAMES.includes(tool));
      expect(unknown, `${name} names a tool that is not registered`).toEqual([]);
    }
  });
});
