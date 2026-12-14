import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { init } from '../../src/cli/commands/init.js';

/**
 * (P8bc): `beacio init` takes no API key. `--key` is an unknown option
 * (an error, not silently ignored), BEACIO_API_KEY is not read, and the snippets
 * carry no key.
 */
describe('beacio init without an API key', () => {
  let fixtureDir: string;
  let cwdSpy: ReturnType<typeof vi.spyOn>;
  let logSpy: MockInstance<typeof console.log>;
  const savedEnv = process.env.BEACIO_API_KEY;

  const write = (rel: string, body: string) => {
    const file = join(fixtureDir, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
  };
  const printed = () => logSpy.mock.calls.map((c) => String(c[0])).join('\n');

  beforeEach(() => {
    fixtureDir = mkdtempSync(join(tmpdir(), 'beacio-cli-keyless-'));
    cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(fixtureDir);
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    process.env.BEACIO_API_KEY = 'wbl_from_env';
  });

  afterEach(() => {
    cwdSpy.mockRestore();
    logSpy.mockRestore();
    if (savedEnv === undefined) {delete process.env.BEACIO_API_KEY;}
    else {process.env.BEACIO_API_KEY = savedEnv;}
    rmSync(fixtureDir, { recursive: true, force: true });
  });

  it('rejects --key as an unknown option', async () => {
    await expect(init(['--key', 'wbl_xxxxx'])).rejects.toThrow('Unknown option for init.');
  });

  it('rejects any other unknown option too', async () => {
    await expect(init(['--verbose'])).rejects.toThrow('Unknown option for init.');
  });

  it('keeps the existing React entry intact', async () => {
    write('package.json', JSON.stringify({ dependencies: { react: '^19.0.0', vite: '^7.0.0' } }));
    write('src/main.tsx', "console.log('app');\n");
    await init([]);
    const entry = readFileSync(join(fixtureDir, 'src/main.tsx'), 'utf8');
    expect(entry).toBe("console.log('app');\n");
    expect(entry).not.toMatch(/key|wbl_/);
    expect(printed()).not.toMatch(/API key|wbl_|YOUR_API_KEY/);
  });

  it('keeps the Next.js server layout intact', async () => {
    write('package.json', JSON.stringify({ dependencies: { next: '^16.0.0', react: '^19.0.0' } }));
    write('app/layout.tsx', 'export default function RootLayout() { return null; }\n');
    await init([]);
    const out = printed();
    expect(out).not.toContain('BeacioProvider');
    expect(readFileSync(join(fixtureDir, 'app/layout.tsx'), 'utf8')).toBe('export default function RootLayout() { return null; }\n');
    expect(out).not.toMatch(/apiKey|wbl_|YOUR_API_KEY/);
  });
});
