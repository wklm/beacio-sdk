import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';
import { migrate } from '../../src/cli/commands/migrate.js';

/**
 * Write the synthetic UNPATCHED brownfield app into `dir`: a minimal jQuery/HTML app
 * that reads navigator.bluetooth from a body-end script (the shape `beacio init`
 * mis-handles via </body> insert), with an iOS filters branch lacking optionalServices
 * and an active-path third-party-browser alert. Clean-room: no real third-party bytes.
 */
function writeSyntheticBrownfieldApp(dir: string): void {
  mkdirSync(join(dir, 'js'), { recursive: true });
  writeFileSync(
    join(dir, 'index.html'),
    [
      '<!DOCTYPE html>',
      '<html>',
      '<head><title>app</title></head>',
      '<body>',
      '  <button id="connect">Connect</button>',
      '  <script src="js/jquery.js"></script>',
      '  <script src="js/main.js"></script>',
      '</body>',
      '</html>',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(dir, 'js', 'main.js'),
    [
      'function userAgent_iOS(){return /iPhone|iPad/.test(navigator.userAgent);}',
      'async function onConnect(){',
      '  if (navigator.bluetooth) {',
      '    var options = {};',
      '    if (userAgent_iOS()) { options.filters = [{ namePrefix: "X" }]; options.acceptAllDevices = false; }',
      '    const selected = await navigator.bluetooth.requestDevice(options);',
      '    const server = await selected.gatt.connect();',
      '    await server.getPrimaryService("battery_service");',
      '  } else {',
      '    alert("Web Bluetooth is not supported by Safari. Please use Bluefy or Web BLE browser.");',
      '  }',
      '}',
      '',
    ].join('\n'),
  );
}

/** A fresh os.tmpdir() directory holding the synthetic UNPATCHED app. */
export function syntheticBrownfieldFork(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  writeSyntheticBrownfieldApp(dir);
  return dir;
}

/** Run `migrate` with cwd swapped to `dir`, restoring cwd + silencing logs. */
export async function migrateIn(dir: string, args: Array<string> = []): Promise<void> {
  const cwd = process.cwd();
  const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    process.chdir(dir);
    await migrate(args);
  } finally {
    process.chdir(cwd);
    logSpy.mockRestore();
  }
}
