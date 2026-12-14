import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

const skillName = 'web-bluetooth-device-app';
const sourceBase = `skill://${skillName}/`;
const resourceBase = `beacio://skills/${skillName}/`;
export const skillFiles = [
  'SKILL.md', 'references/api-reference.md', 'references/quickstart.md',
  'references/recipes.md', 'references/troubleshooting.md',
] as const;

const manifestSchema = z.object({
  uri: z.literal(sourceBase + 'SKILL.md'),
  frontmatter: z.object({ name: z.literal(skillName), description: z.string().min(1) }),
  resources: z.array(z.object({ uri: z.string(), digest: z.string(), size: z.number().int() })).length(skillFiles.length),
});

export function checkedSkill(content: unknown) {
  const { manifest, files } = z.object({
    manifest: manifestSchema,
    files: z.record(z.enum(skillFiles), z.string()),
  }).parse(content);
  return skillFiles.map(path => {
    const expected = manifest.resources.find(f => f.uri === sourceBase + path);
    const text = files[path];
    const digest = 'sha256:' + createHash('sha256').update(text).digest('hex');
    if (!expected || digest !== expected.digest || Buffer.byteLength(text) !== expected.size) {
      throw new Error('Invalid bundled skill file: ' + path);
    }
    const description = path === 'SKILL.md' ? manifest.frontmatter.description : `BLE web app skill · ${path}`;
    return { uri: resourceBase + path, description, text };
  });
}

// Standard resources work with the current stdio protocol. Reading one never activates a skill.
export function registerSkillResources(server: McpServer) {
  const bundle = new URL('../skill-files.json', import.meta.url);
  if (!existsSync(bundle)) {return;}
  for (const { uri, description, text } of checkedSkill(JSON.parse(readFileSync(bundle, 'utf8')))) {
    const mimeType = 'text/markdown';
    server.registerResource(uri, uri, { description, mimeType }, async () => ({
      contents: [{ uri, mimeType, text }],
    }));
  }
}
