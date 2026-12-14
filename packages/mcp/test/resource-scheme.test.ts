import { describe, expect, it } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerResources } from '../src/resources/index.js';

/** The SDK keys resources by their URI. Check it as well as the public read callback. */
function collectRegistered(): Array<{ uri: string; name: string; readCallback: () => Promise<unknown> }> {
  const server = new McpServer({ name: 'test', version: '0.0.0' });
  registerResources(server);
  const registry = (server as unknown as {
    _registeredResources: Record<string, { name: string; readCallback: () => Promise<unknown> }>;
  })._registeredResources;
  return Object.entries(registry).map(([uri, resource]) => ({ uri, ...resource }));
}

describe('resource URI scheme', () => {
  const registered = collectRegistered();

  it('registers at least the seven documented resources', () => {
    expect(registered.length).toBeGreaterThanOrEqual(7);
  });

  it('every registered resource name uses the beacio:// scheme', () => {
    for (const r of registered) {
      expect(r.name.startsWith('beacio://')).toBe(true);
      expect(r.uri).toBe(r.name);
    }
  });

  it('every read callback echoes back only beacio:// uris', async () => {
    for (const r of registered) {
      const result = (await r.readCallback()) as { contents: Array<{ uri: string }> };
      expect(result.contents.length).toBeGreaterThan(0);
      for (const content of result.contents) {
        expect(content.uri.startsWith('beacio://')).toBe(true);
      }
    }
  });

  it('the changelog resource documents the beacio:// scheme', async () => {
    const changelog = registered.find((r) => r.name === 'beacio://changelog');
    if (!changelog) {throw new Error('Missing changelog');}
    const result = (await changelog.readCallback()) as { contents: Array<{ text: string }> };
    expect(result.contents[0]?.text).toContain('BREAKING: every resource URI uses the `beacio://` scheme');
  });
});
