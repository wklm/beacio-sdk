import { INTENTS } from '../tools/install-plan.js';
import { PROFILES } from '../tools/example.js';

export function printHelp() {
  console.log(`
  beacio · Bluetooth Low Energy for Safari web apps

  beacio <command> [options]
  Reuse the launcher that printed this help to keep the same CLI version.

  --json                        Discover commands, BLE capabilities and release status
  guide [api]                   Read offline Safari examples, recovery and Stop steps
  init [--framework <name>]     Preserve existing code or start a read-only page
  devices [id]                  List documented interfaces or print one JSON record
  app [profile]                 Create a standalone page alongside project metadata
  init --agents [--remove]      Preview guidance in AGENTS.md and CLAUDE.md
    [--force]                   Include edited blocks after local review
    [--apply --review <sha256>] Apply the approved preview
  app or init --dry-run         Preview local changes without writing
  check [--brownfield] [--intent <intent>]   Check the source for one requested role
  report [options]              Preview a redacted problem report offline. See report --help for fields.
  share <directory> [--spa]     Review locally. Add --yes <sha256> only with approval for a temporary public URL.
  preview <directory> [--spa]   Review static files and SHA-256 offline
  migrate [--dry-run]           Review first. Without --dry-run or --json this edits files.
  migrate --json [--intent <intent>] [--apply <sha256>]   Preview or apply reviewed edits
  --help, -h                    Show this help
  --version, -v                 Show version

  Add --json before or after a command for one structured result.
  Use <command> --help --json for actions, arguments and effects.
  Exit 0 on success or review, 1 on error findings or failure, 2 on invalid usage.
  Intents · ${INTENTS.join(', ')}
  Examples · ${PROFILES.join(', ')}
  Try app custom for any BLE service. Use the curtain simulator before a real device.
  Start with check for an existing app. Review changes with migrate --dry-run.
  Open the app over HTTPS in Safari and allow beacio on the site.
  `);
}
