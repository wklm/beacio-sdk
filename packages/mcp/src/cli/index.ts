#!/usr/bin/env node

/**
 * `beacio` CLI (shipped from @beacio/mcp alongside the `beacio-mcp` bin).
 *
 * CLI tool for integrating Beacio into web projects.
 * Usage: beacio <command> [options]
 */

import { diagnostic, UsageError } from '../errors.js';
import { failureExit } from './exit-codes.js';
import { ShareError } from './utils/share-errors.js';
import { PreviewError } from './utils/preview-errors.js';
import { createRequire } from 'node:module';
import { init } from './commands/init.js';
import { app } from './commands/app.js';
import { migrate } from './commands/migrate.js';
import { check } from './commands/check.js';
import { deviceIndex, deviceRecord } from '../tools/device-library.js';
import { printHelp } from './help.js';

const args = process.argv.slice(2);
const command = args[0];

function version() {
  const require = createRequire(import.meta.url);
  return (require('../../package.json') as { version: string }).version;
}

async function main() {
  if (args.includes('--json')) {
    const { jsonCommand, cliFailure } = await import('./discovery.js');
    const result = await jsonCommand(args, version()).catch(() => cliFailure('internal_error'));
    if (result.ok) {
      console.log(JSON.stringify(result));
    } else {
      const issue = ('error' in result && result.error) || cliFailure('internal_error').error;
      const error = { ...issue, ...diagnostic(issue.code) };
      process.exitCode = failureExit(error.code);
      console.log(JSON.stringify({ ...result, error, source_url: error.docs_url }));
    }
    return;
  }

  try {
    const help = command === '--help' || command === '-h';
    const showVersion = command === '--version' || command === '-v';
    if ((help || showVersion) && args.length !== 1) {throw new UsageError('Use beacio --help or beacio --version.');}
    if (!command || help) {return printHelp();}
    if (showVersion) {console.log(version()); return;}
    if (args.length === 2 && ['--help', '-h'].includes(args[1])
      && ['app', 'init', 'check', 'migrate'].includes(command)) {return printHelp();}
    switch (command) {
      case 'guide': {
        const { guide } = await import('./discovery.js');
        const result = guide(args.slice(1));
        if (result.error) {throw new UsageError(result.error.message + ' Run ' + result.error.recovery);}
        if (result.modes) {
          for (const mode of result.modes) {console.log('beacio guide ' + mode.api + ' · ' + mode.description);}
        } else {
          console.log(JSON.stringify(result, null, 2));
        }
        break;
      }
      case 'devices':
        if (args.length > 2) {throw new UsageError('Use beacio devices followed by one public profile ID. Do not pass device data.');}
        console.log(!args[1] || args[1] === '-h' || args[1] === '--help'
          ? deviceIndex() : JSON.stringify(deviceRecord(args[1]), null, 2));
        break;
      case 'app':
        app(args.slice(1));
        break;
      case 'init':
        await init(args.slice(1));
        break;
      case 'migrate':
        await migrate(args.slice(1));
        break;
      case 'check':
        await check(args.slice(1));
        break;
      case 'report': {
        const { report } = await import('./commands/report.js');
        report(args.slice(1));
        break;
      }
      case 'share': {
        const { share } = await import('./commands/share.js');
        await share(args.slice(1));
        break;
      }
      case 'preview': {
        const { preview } = await import('./commands/preview.js');
        await preview(args.slice(1));
        break;
      }
      default:
        throw new UsageError('Unknown command. Run beacio --help.');
    }
  } catch (error) {
    const code = error instanceof UsageError || error instanceof PreviewError || error instanceof ShareError ? error.code : 'project_error';
    console.error('Error:', error instanceof Error ? error.message : 'Review the project and run beacio --help.');
    process.exitCode = failureExit(code);
  }
}

await main();
