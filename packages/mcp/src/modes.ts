import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export type ServerMode = 'consumer' | 'developer';

export interface ParsedFlags {
  mode: ServerMode;
  readOnly: boolean;
  localOnly: boolean;
  experimentalTools: Array<string>;
}

export function autoDetectMode(): ServerMode {
  const cwd = process.cwd();
  const agentsPath = join(cwd, 'AGENTS.md');
  const hasAgentsMd = existsSync(agentsPath) && statSync(agentsPath).isFile();
  const pkgPath = join(cwd, 'package.json');
  let isMonorepo = false;
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { name?: string };
      isMonorepo = pkg.name === 'beacio-safari-extension';
    } catch { /* not valid JSON */ }
  }
  return (hasAgentsMd && isMonorepo) ? 'developer' : 'consumer';
}
