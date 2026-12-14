import { failureInfo } from '../errors.js';
import { docsUrl } from '../tools/_common.js';
import { safariCapabilities, scanDetails } from '../tools/install-plan.js';
import { scanPage } from '../tools/scan-page.js';
import { runIOSExtrasGuide } from '../tools/ios-extras-guide.js';
import { PREVIEW_RELEASE } from '../preview/release.js';
import { exitCodes } from './exit-codes.js';
import { cliDescriptions, cliResult } from './result.js';

const schema = 'beacio.cli.v1';
function guideIndex() {
  return safariCapabilities.map(([intent, description, api, method]) => ({
    intent, description, api, method, argv: ['beacio', 'guide', api, '--json'],
  }));
}

export function guide(args: ReadonlyArray<string>) {
  const command = 'guide';
  if (!args.length || (args.length === 1 && ['--help', '-h'].includes(args[0]))) {
    return { schema, command, ok: true, help: true, modes: guideIndex() };
  }
  const capability = safariCapabilities.find(([, , api]) => api === args[0]);
  if (!capability || args.length !== 1) {
    return { schema, command, ok: false, error: {
      ...failureInfo('invalid_arguments', 'Choose one Safari capability.'), recovery: 'beacio guide --json',
    } };
  }
  const [intent, description, api, method] = capability;
  const details = api === 'scan' ? {
    ...scanDetails, description, requires_app_store: true, requires_companion: false,
    prerequisites: ['Use HTTPS and call requestLEScan from a tap. No chooser or website pass is needed.'],
    example: scanPage().html,
  } : runIOSExtrasGuide({ api });
  return { schema, command, ok: true, api, intent, method, ...details };
}

function discover(version: string) {
  function describe(name: string, description: string) {
    return { description, argv: ['beacio', name, '--help', '--json'] };
  }
  return {
    schema, command: 'help', ok: true, version,
    invocation: { argv0: 'beacio', reuseLauncher: true, argsStartIndex: 1, cwd: 'app-root', shell: false },
    platform: {
      safari: 'Safari has no native Web Bluetooth. The beacio extension supplies navigator.bluetooth on iPhone and iPad over HTTPS. Allow it on this website in a regular Safari tab.',
      ble: 'Keep existing browser support. Use any documented BLE protocol and framework. No SDK or device profile is required.',
      quickstart: docsUrl('/quickstart.md'),
      setup: 'https://beacio.com/setup',
      extras: guideIndex(),
    },
    commands: {
      ...Object.fromEntries(Object.entries(cliDescriptions).map(([name, info]) => [name, describe(name, info.description)])),
      guide: describe('guide', 'Read offline Safari examples, prerequisites, fallback and Stop steps.'),
      report: describe('report', 'Prepare a local redacted issue draft. Ask before opening its GitHub link or submitting.'),
      share: describe('share', 'Prefer existing HTTPS. Review a static directory offline before asking permission for a temporary public link.'),
      preview: {
        ...describe('preview', 'Review a finished static build offline before asking for publication approval.'),
        schema: 'beacio.preview.v1', hostingEnabled: PREVIEW_RELEASE.enabled,
      },
    },
    privacy: 'Keep device data on the phone. Do not pass credentials, readings or identifiers. Local checks cannot establish hardware support.',
    website: {
      guide: 'https://beacio.com/docs#registered-websites',
      pass: 'Foreground BLE works without a pass. For eligible extras the first 30 days start automatically on the first pass request for a top-level HTTPS DNS origin. Check each method, companion and permission separately.',
    },
    exitCodes,
  };
}

export function cliFailure(code: 'invalid_arguments' | 'internal_error') {
  return { schema, command: 'unknown', ok: false, error: {
    ...failureInfo(code),
    recovery: 'beacio --json',
  } };
}

export async function jsonCommand(argv: ReadonlyArray<string>, version: string) {
  const args = argv.filter(arg => arg !== '--json');
  if (args.length !== argv.length - 1) {return cliFailure('invalid_arguments');}
  const [command, ...input] = args;
  switch (command) {
    case undefined:
    case '--help':
    case '-h':
      return input.length ? cliFailure('invalid_arguments') : discover(version);
    case '--version':
    case '-v':
      return input.length ? cliFailure('invalid_arguments') : { schema, command: 'version', ok: true, version };
    case 'app':
    case 'devices':
    case 'check':
    case 'init':
    case 'migrate':
      return cliResult(command, input);
    case 'guide':
      return guide(input);
    case 'report': {
      const { reportJson } = await import('./commands/report.js');
      return reportJson(input);
    }
    case 'share': {
      const { shareJson } = await import('./commands/share.js');
      return shareJson(input);
    }
    case 'preview': {
      const { previewJson } = await import('./commands/preview.js');
      return previewJson(input);
    }
    default:
      return cliFailure('invalid_arguments');
  }
}
