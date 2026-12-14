import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const curtainModels = ['switchbot-curtain', 'switchbot-curtain-3'] as const;
type Model = (typeof curtainModels)[number];

/** The public examples live at the mirror root. Read only the bundled page after installation. */
export function sourceTemplate() {
  const repository = join(import.meta.dirname, '../../../..');
  const example = 'examples/curtain/index.html';
  const file = [join(repository, 'sdk-public', example), join(repository, example)].find(path => existsSync(path));
  if (!file) {throw new Error('Missing curtain example in the workspace.');}
  return readFileSync(file, 'utf8');
}

export function curtainPage(model: Model) {
  const source = import.meta.url.endsWith('.ts') ? sourceTemplate()
    : readFileSync(join(import.meta.dirname, '../curtain.html'), 'utf8');
  const marker = "const BEACIO_CURTAIN_EXAMPLE = 'switchbot-curtain';";
  if (!curtainModels.includes(model) || source.split(marker).length !== 2) {
    throw new Error('Unknown curtain template or profile');
  }
  const html = source.replace(marker, `const BEACIO_CURTAIN_EXAMPLE = '${model}';`);
  const code = /<script type="module">([\s\S]+)<\/script>/.exec(html)?.[1];
  if (!code) {throw new Error('Missing curtain script');}
  return { code, html };
}
