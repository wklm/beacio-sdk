import { spawn } from 'node:child_process';
import {
  accessSync, constants, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join, relative, sep } from 'node:path';
import type { PreviewTransport } from './preview-api.js';
import type { Snapshot } from './preview-json.js';
import { ShareError } from './share-errors.js';
import type { ShareCode } from './share-errors.js';
import { listen } from './share-site.js';
import type { ShareSite } from './share-site.js';
import { announcement, verifyPage } from './share-verification.js';

export interface ShareRuntime {
  transport: PreviewTransport;
  signal?: AbortSignal;
  startupMs?: number;
}

function outside(project: string, file: string) {
  const part = relative(project, file);
  return isAbsolute(part) || part === '..' || part.startsWith('..' + sep);
}

// npm launchers prepend workspace bin directories. Never let a project choose an executable.
function connector() {
  const project = realpathSync(process.cwd());
  const name = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(dir) || !outside(project, dir) || dir.split(sep).includes('node_modules')) {continue;}
    try {
      const file = realpathSync(join(dir, name));
      if (!outside(project, file) || file.split(sep).includes('node_modules')) {continue;}
      const stat = statSync(file);
      if (!stat.isFile() || (stat.mode & 0o002) !== 0) {continue;}
      accessSync(file, constants.X_OK);
      return file;
    } catch { /* Continue with the next absolute PATH entry. */ }
  }
  throw new ShareError('cloudflared_missing');
}

function launch(binary: string, host: string, home: string) {
  // Avoid both user and system tunnel settings, credentials and update checks.
  const config = join(home, 'empty.yml');
  writeFileSync(config, '{}\n', { flag: 'wx', mode: 0o600 });
  const argv = [
    'tunnel', '--config', config, '--no-autoupdate', '--metrics', '127.0.0.1:0',
    '--http-host-header', host, '--url', 'http://' + host,
  ];
  return spawn(binary, argv, {
    cwd: home, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { HOME: home, XDG_CONFIG_HOME: home, USERPROFILE: home, TMPDIR: home, TEMP: home, TMP: home, NO_COLOR: '1' },
  });
}

function remove(home: string) {
  try {rmSync(home, { recursive: true, force: true, maxRetries: 2 });}
  catch {process.exitCode = 1;}
}

async function start(binary: string, home: string, site: ShareSite, runtime: ShareRuntime) {
  const child = launch(binary, site.host, home);
  const controller = new AbortController();
  const { signal } = controller;
  let active = false;
  let killTimer: NodeJS.Timeout | undefined;
  const deadline = setTimeout(() => stop('startup_timeout'), runtime.startupMs ?? 35_000);
  const stopped = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  const userStop = () => stop('cancelled');
  const failed = () => stop('connector_failed');
  function kill() {
    if (child.exitCode === null && child.signalCode === null) {child.kill('SIGKILL');}
    child.stdout.destroy();
    child.stderr.destroy();
  }
  function emergencyExit() {
    kill();
    remove(home);
  }
  function stop(code: ShareCode) {
    if (signal.aborted) {return;}
    clearTimeout(deadline);
    controller.abort(new ShareError(code, true));
    site.stopServing();
    if (active && code !== 'cancelled') {process.exitCode = 1;}
    if (child.exitCode === null && child.signalCode === null) {child.kill('SIGTERM');}
    killTimer = setTimeout(kill, 1000);
  }
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
  const cleanup = new Promise<void>(resolve => {
    child.once('close', () => {
      failed();
      clearTimeout(killTimer);
      site.close();
      for (const event of signals) {process.off(event, userStop);}
      process.off('exit', emergencyExit);
      runtime.signal?.removeEventListener('abort', userStop);
      remove(home);
      resolve();
    });
  });
  for (const event of signals) {process.on(event, userStop);}
  process.once('exit', emergencyExit);
  runtime.signal?.addEventListener('abort', userStop, { once: true });
  child.once('error', failed);
  child.once('exit', failed);
  child.stdout.on('error', failed);
  child.stderr.on('error', failed);
  site.server.once('error', failed);
  if (runtime.signal?.aborted) {userStop();}
  try {
    const url = await Promise.race([announcement([child.stderr, child.stdout], signal), stopped]);
    await Promise.race([verifyPage(url, site.index, runtime.transport, signal), stopped]);
    if (signal.aborted || child.exitCode !== null || child.signalCode !== null) {throw new ShareError('connector_failed', true);}
    clearTimeout(deadline);
    active = true;
    return url;
  } catch (error) {
    failed();
    await cleanup;
    throw error;
  }
}

/** On success the foreground CLI owns this session until interrupted or the connector exits. */
export async function openTunnel(snapshot: Snapshot, approval: string, runtime: ShareRuntime) {
  if (approval !== snapshot.sha256) {throw new ShareError('digest_mismatch');}
  if (runtime.signal?.aborted) {throw new ShareError('cancelled');}
  const binary = connector();
  const site = await listen(snapshot, approval);
  let home: string | undefined;
  try {
    if (runtime.signal?.aborted) {throw new ShareError('cancelled');}
    const temporary = realpathSync(tmpdir());
    if (!outside(realpathSync(process.cwd()), temporary)) {throw new ShareError('local_error');}
    home = mkdtempSync(join(temporary, 'beacio-share-'));
    return await start(binary, home, site, runtime);
  } catch (error) {
    if (site.server.listening) {site.close();}
    if (home) {remove(home);}
    if (error instanceof ShareError) {throw error;}
    throw new ShareError('connector_failed', true);
  }
}
