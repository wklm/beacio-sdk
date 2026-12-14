import { UsageError } from '../../errors.js';
import { checkIntent } from '../../tools/verify-integration.js';
import { INTENTS } from '../../tools/install-plan.js';
import type { Intent } from '../../tools/install-plan.js';
import { analyzePage, analyzeSource, finding } from '../../tools/source-analysis.js';
import type { Finding, Operation } from '../../tools/source-analysis.js';
import { entryLinks } from '../utils/entry-links.js';
import { projectSources } from '../utils/project.js';

export function checkProject(root: string) {
  const { sources, incomplete } = projectSources(root);
  const linked = entryLinks(sources);
  const page = analyzePage(sources.filter(file => linked.has(file.path)));
  const findings: Array<Finding & { path?: string; unlinkedOperations?: Array<Operation> }> = [];
  const operations = new Set<Operation>();
  const unlinked = new Map<string, Array<Operation>>();
  let observed = false;
  const omitted = { count: 0, errors: 0 };
  for (const { path, text } of sources) {
    const report = page.get(path) ?? analyzeSource(text, path);
    observed ||= report.operations.length > 0;
    if (report.omitted && (!linked.size || linked.has(path))) {
      omitted.count += report.omitted.count;
      omitted.errors += report.omitted.errors;
    }
    if (!linked.has(path)) {
      if (!linked.size && report.findings.length) {
        // Keep actionable diagnostics when the framework chooses its own entry.
        for (const issue of report.findings) {
          findings.push({ ...issue, path, unlinkedOperations: report.operations });
        }
      } else if (report.operations.length) {unlinked.set(path, report.operations);}
      continue;
    }
    for (const op of report.operations) {operations.add(op);}
    for (const issue of report.findings) {findings.push({ ...issue, path });}
  }
  for (const [path, candidates] of unlinked) {
    const unlinkedOperations = candidates.filter(op => !operations.has(op));
    if (unlinkedOperations.length) {findings.push({ ...finding('unverified_link'), path, unlinkedOperations });}
  }
  if (incomplete) {findings.push(finding('incomplete'));}
  // An isolated lookup or write is BLE evidence, even without a verified chooser.
  if (!observed && findings.every(f => ['syntax', 'incomplete', 'too_large'].includes(f.code))) {
    findings.push(finding('no_ble'));
  }
  return { operations: [...operations], findings, ...(omitted.count ? { omitted } : {}) };
}

export function checkArguments(args: ReadonlyArray<string>) {
  let intent: Intent | undefined;
  let brownfield = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--brownfield' && !brownfield) {
      brownfield = true;
    } else if (args[i] === '--intent' && !intent) {
      const value = args[++i];
      intent = INTENTS.find(role => role === value);
      if (!intent) {return null;}
    } else {return null;}
  }
  return { intent };
}

export function inspectProject(intent?: Intent) {
  const { findings, operations, omitted } = checkProject(process.cwd());
  const unlinked = findings.flatMap(issue => issue.unlinkedOperations ?? []);
  const observed = [...operations, ...unlinked];
  const missing = intent && checkIntent(intent, observed);
  if (missing) {findings.unshift(missing);}
  findings.sort((a, b) => Number(b.severity === 'error') - Number(a.severity === 'error'));
  return { findings, operations, observed, missing, omitted };
}

export async function check(args: Array<string>): Promise<void> {
  const options = checkArguments(args);
  if (!options) {throw new UsageError('Use beacio check [--brownfield] [--intent <intent>]. See beacio check --help.');}
  const { operations, findings, omitted } = inspectProject(options.intent);
  console.log('Static BLE checks. No device or network access.');
  for (const operation of operations) {console.log('  [found] ' + operation);}
  for (const f of findings) {
    const location = f.path ? f.path + (f.line ? ':' + f.line : '') + ' ' : '';
    console.log(`  [${f.severity}] ${location}${f.code} ${f.fix} ${f.service_uuids?.join(', ') ?? ''} ${f.source_url}`);
  }
  if (omitted) {console.log(`${omitted.count} additional findings omitted, including ${omitted.errors} errors.`);}
  if (findings.some(f => f.severity === 'error')) {process.exit(1);}
  if (findings.length) {console.log('Review the findings locally and run beacio check again.'); return;}
  console.log('Test the HTTPS page in Safari with beacio enabled. Confirm a live result and verify Stop.');
}
