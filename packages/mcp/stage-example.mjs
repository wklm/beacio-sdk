import { writeFileSync } from 'node:fs';
import { URL } from 'node:url';
import { sourceTemplate } from './dist/tools/curtain-page.js';

writeFileSync(new URL('./dist/curtain.html', import.meta.url), sourceTemplate());
