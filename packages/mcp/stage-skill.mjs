/** Bundle the public sibling skill during a workspace build. No sibling is read at runtime. */
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { URL } from 'node:url';
import { checkedSkill, skillFiles } from './dist/resources/skill.js';

const manifestPath = new URL('../skill/mcp-skill.json', import.meta.url);
if (existsSync(manifestPath)) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const root = realpathSync(new URL('../skill/skills/web-bluetooth-device-app/', import.meta.url));
  const files = Object.fromEntries(skillFiles.map(path => {
    const file = join(root, path);
    if (realpathSync(file) !== file) {throw new Error('Unexpected link in the skill bundle');}
    return [path, readFileSync(file, 'utf8').replaceAll('\r\n', '\n')];
  }));
  const bundle = { manifest, files };
  checkedSkill(bundle);
  writeFileSync(new URL('./dist/skill-files.json', import.meta.url), JSON.stringify(bundle));
}
