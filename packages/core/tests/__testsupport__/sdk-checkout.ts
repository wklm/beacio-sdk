import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Check the generated manifest. A missing source file in a full checkout must still fail.
const manifest: { name: string } = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../../../../package.json'), 'utf8'),
);
export const isSdkMirror = manifest.name === 'beacio-sdk';
