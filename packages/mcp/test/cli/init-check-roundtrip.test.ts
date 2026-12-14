import policy from '../../src/data/agent-guidance.json' with { type: 'json' };
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { init } from '../../src/cli/commands/init.js';
import { updateGuidance } from '../../src/cli/commands/guidance.js';
import { check } from '../../src/cli/commands/check.js';

describe('init and check', () => {
  let dir: string;
  let printed: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'beacio-init-'));
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    vi.spyOn(process, 'exit').mockImplementation(code => { throw new Error('exit ' + code); });
    printed = vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  function applyGuidance() {
    const plan = updateGuidance(dir, { apply: false, remove: false, force: false });
    if (!plan.applyArgs) {throw new Error('Expected a reviewable change');}
    return init(plan.applyArgs);
  }

  it('creates one working page in an empty directory, then leaves it intact', async () => {
    await init([]);
    const file = join(dir, 'index.html');
    const page = readFileSync(file, 'utf8');
    expect(page).toContain('navigator.bluetooth.requestDevice');
    expect(page).not.toContain('cdn.beacio.com');
    await init([]);
    expect(readdirSync(dir)).toEqual(['index.html']);
    expect(readFileSync(file, 'utf8')).toBe(page);
    await check([]);
    await check(['--brownfield']);
    expect(process.exit).not.toHaveBeenCalled();
  });

  it('never overwrites existing HTML or reports readiness for an empty page', async () => {
    writeFileSync(join(dir, 'index.html'), '<main>Existing project</main>');
    await init([]);
    expect(readFileSync(join(dir, 'index.html'), 'utf8')).toBe('<main>Existing project</main>');
    await expect(check([])).rejects.toThrow('exit 1');
  });

  it('can start a page after optional project instructions', async () => {
    await applyGuidance();
    const instructions = readFileSync(join(dir, 'AGENTS.md'), 'utf8');
    expect(instructions).toContain('window.beacioIOS.peripheral without a chooser');
    expect(instructions).toContain(policy.consent);
    expect(instructions).toContain(policy.phone);
    await init([]);
    await check([]);
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe(instructions);
  });

  it('previews AGENTS.md separately and appends exactly once while preserving existing rules', async () => {
    const file = join(dir, 'AGENTS.md');
    const original = '# Project\r\nKeep the existing stack.';
    writeFileSync(file, original);
    await init(['--agents']);
    expect(readFileSync(file, 'utf8')).toBe(original);
    expect(printed).toHaveBeenCalledWith(expect.stringContaining('navigator.bluetooth'));
    await applyGuidance();
    const after = readFileSync(file, 'utf8');
    expect(after.startsWith(original + '\r\n\r\n')).toBe(true);
    expect(after).toContain('premium.md');
    expect(after).toContain('offline with beacio preview dist');
    expect(after).toContain('independent Stop');
    await init(['--agents', '--apply']);
    expect(readFileSync(file, 'utf8')).toBe(after);
    expect(readdirSync(dir)).toEqual(['AGENTS.md']);
  });

  it('refuses to append project instructions through a link', async () => {
    const target = join(dir, 'other.md');
    writeFileSync(target, '# Other');
    symlinkSync(target, join(dir, 'AGENTS.md'));
    await expect(init(['--agents', '--apply'])).rejects.toThrow('regular project file');
    expect(readFileSync(target, 'utf8')).toBe('# Other');
  });
});
