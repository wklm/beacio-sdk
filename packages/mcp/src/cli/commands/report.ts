import { UsageError } from '../../errors.js';
import { reportDraftTool, reportInput } from '../../tools/report-draft.js';

const envelope = { schema: 'beacio.cli.v1', command: 'report' } as const;
type Field = keyof typeof reportInput.shape;
const fields = Object.keys(reportInput.shape) as Array<Field>;
const flags = new Map(fields.map(field => ['--' + field.replaceAll('_', '-'), field]));

export function reportJson(args: ReadonlyArray<string>) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    const options = Object.fromEntries([...flags].map(([flag, key]) => [flag, reportInput.shape[key].description]));
    return { ...envelope, ok: true, help: true, description: reportDraftTool.description, options } as const;
  }
  const input: Partial<Record<Field, string>> = {};
  for (let i = 0; i < args.length; i += 2) {
    const field = flags.get(args[i]);
    const value = args[i + 1];
    if (!field || Object.hasOwn(input, field) || !value?.trim() || value.startsWith('-')) {
      return { ...envelope, ok: false, error: {
        code: 'invalid_arguments', message: 'Use each report flag once with a single value.',
        recovery: 'beacio report --help --json',
      } } as const;
    }
    input[field] = value;
  }
  return { ...envelope, ok: true, ...reportDraftTool.run(input) } as const;
}

export function report(args: ReadonlyArray<string>) {
  const result = reportJson(args);
  if (!result.ok) {
    throw new UsageError(result.error.message + ' Run ' + result.error.recovery + '.');
  }
  if ('help' in result) {
    console.log('beacio report [options] [--json]');
    console.log(result.description);
    for (const [flag, description] of Object.entries(result.options)) {
      console.log('  ' + flag + ' <value> · ' + description);
    }
    return;
  }
  console.log(result.privacy);
  console.log(result.draft);
  console.log('Nothing submitted. Opening this link sends the draft to GitHub. Ask before opening or submitting.');
  console.log(result.issue_url);
}
