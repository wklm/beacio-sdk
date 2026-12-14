import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { readFileSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { migrateIn, syntheticBrownfieldFork } from '../support/brownfield-app.js';
import { runPatchExistingApp } from '../../src/tools/patch-existing-app.js';

describe('existing projects', () => {
  it('previews changes, preserves HTML and applies the same edits as MCP exactly once', async () => {
    const work = syntheticBrownfieldFork('ble-existing-');
    try {
      const path = join(work, 'js/main.js');
      const html = readFileSync(join(work, 'index.html'), 'utf8');
      writeFileSync(join(work, 'unrelated.js'), ' '.repeat(300_000));
      const source = readFileSync(path, 'utf8');
      const plan = runPatchExistingApp({ entry_js: source, js_path: 'js/main.js' });
      await migrateIn(work, ['--dry-run']);
      expect(readFileSync(path, 'utf8')).toBe(source);
      await migrateIn(work);
      const after = readFileSync(path, 'utf8');
      const planned = plan.files_to_edit.reduce((text, e) => text.slice(0, e.start) + e.insert + text.slice(e.end), source);
      expect(after).toBe(planned);
      expect(after).toContain('optionalServices = ["0000180f-0000-1000-8000-00805f9b34fb"]');
      expect(after).toContain('https://beacio.com/setup');
      expect(after).not.toContain('Bluefy');
      expect(readFileSync(join(work, 'index.html'), 'utf8')).toBe(html);
      await migrateIn(work);
      expect(readFileSync(path, 'utf8')).toBe(after);
    } finally { rmSync(work, { recursive: true, force: true }); }
  });

  it('ignores a linked script, traversal and unrelated source even when the file contains a fixable chooser', async () => {
    const work = syntheticBrownfieldFork('ble-scope-');
    try {
      const path = join(work, 'js/main.js');
      const source = readFileSync(path, 'utf8');
      symlinkSync(path, join(work, 'other.js'));
      symlinkSync(join(work, 'js'), join(work, 'alias'));
      writeFileSync(join(work, 'index.html'), '<script src="other.js"></script><script src="../outside.js"></script><script src="alias/main.js"></script>');
      await migrateIn(work);
      expect(readFileSync(path, 'utf8')).toBe(source);
      writeFileSync(join(work, 'index.html'), '<base href="https://example.test/"><script src="js/main.js"></script>');
      await migrateIn(work);
      expect(readFileSync(path, 'utf8')).toBe(source);
    } finally { rmSync(work, { recursive: true, force: true }); }
  });
});
