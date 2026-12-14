// Shared by the local packer and the receiver. Keep this module Web API only.
import { embeddedPreviewKey } from './grant.js';

export const PREVIEW_LIMITS = Object.freeze({
  files: 1000,
  fileBytes: 10 * 1024 * 1024,
  totalBytes: 20 * 1024 * 1024,
  headerBytes: 1024 * 1024,
  pathBytes: 512,
  segments: 20,
  // Hosting ceilings shared with the receiver. Offline review spends neither.
  buildsPerProjectRollingHour: 6,
  assetBytesPerProjectUtcHour: 128 * 1024 * 1024,
});

export interface PreviewFile {
  readonly path: string;
  readonly size: number;
  readonly sha256: string;
  readonly type: string;
}

export interface PreviewManifest {
  readonly version: 1;
  readonly spa: boolean;
  readonly files: ReadonlyArray<PreviewFile>;
  readonly totalBytes: number;
}

export type PreviewTarget = 'offline' | 'check-hosting' | 'public-preview';

export interface PreviewIssue {
  readonly path: string;
  readonly code:
    | 'directory' | 'spa' | 'entry' | 'path' | 'hidden' | 'source' | 'config' | 'credentials'
    | 'source-map' | 'file-type' | 'encoding' | 'link' | 'read' | 'changed' | 'file-size'
    | 'file-count' | 'total-size' | 'header-size' | 'public-form';
  readonly message: string;
}

const types = new Map([
  ['html', 'text/html; charset=utf-8'],
  ['htm', 'text/html; charset=utf-8'],
  ['css', 'text/css; charset=utf-8'],
  ['js', 'text/javascript; charset=utf-8'],
  ['mjs', 'text/javascript; charset=utf-8'],
  ['json', 'application/json; charset=utf-8'],
  ['webmanifest', 'application/manifest+json; charset=utf-8'],
  ['xml', 'application/xml; charset=utf-8'],
  ['txt', 'text/plain; charset=utf-8'],
  ['csv', 'text/csv; charset=utf-8'],
  ['vtt', 'text/vtt; charset=utf-8'],
  ['svg', 'image/svg+xml; charset=utf-8'],
  ['ico', 'image/x-icon'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['png', 'image/png'],
  ['apng', 'image/apng'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['avif', 'image/avif'],
  ['bmp', 'image/bmp'],
  ['woff', 'font/woff'],
  ['woff2', 'font/woff2'],
  ['ttf', 'font/ttf'],
  ['otf', 'font/otf'],
  ['eot', 'application/vnd.ms-fontobject'],
  ['mp3', 'audio/mpeg'],
  ['m4a', 'audio/mp4'],
  ['aac', 'audio/aac'],
  ['wav', 'audio/wav'],
  ['flac', 'audio/flac'],
  ['ogg', 'audio/ogg'],
  ['opus', 'audio/ogg'],
  ['mp4', 'video/mp4'],
  ['webm', 'video/webm'],
  ['mov', 'video/quicktime'],
  ['wasm', 'application/wasm'],
  ['glb', 'model/gltf-binary'],
  ['gltf', 'model/gltf+json; charset=utf-8'],
  ['bin', 'application/octet-stream'],
]);

export function previewContentType(path: string): string | undefined {
  const dot = path.lastIndexOf('.');
  return dot > path.lastIndexOf('/') ? types.get(path.slice(dot + 1).toLowerCase()) : undefined;
}

const encoder = new TextEncoder();

/** UTF-8 byte order is independent of the host's locale and filesystem. */
export function comparePreviewPaths(a: string, b: string): number {
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    if (left[i] !== right[i]) {return left[i] - right[i];}
  }
  return left.length - right.length;
}

const projectDirectories = new Set([
  'node_modules', 'src', 'test', 'tests', '__tests__', 'coverage', '__macosx', '__pycache__',
  'server', 'functions', '_worker.js', 'private', 'config', 'secrets', 'credentials',
]);
const projectFile = /^(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-(?:lock|workspace)\.ya?ml|bun\.lockb?|deno\.jsonc?|(?:ts|js)config(?:\..*)?\.json)$/i;
const configFile = /(?:^|\.)(?:config|settings|env|wrangler|vercel|netlify|firebase)(?:\.|$)|^_(?:headers|redirects|routes\.json|worker\.js)$/i;
const credentialFile = /^(?:credentials?|secrets?|api[-_]?keys?|service[-_]?account|client[-_]?(?:secret|credentials)|private[-_]?key|id_(?:rsa|ed25519)|google-services)(?:[._-]|$)|\.(?:pem|p12|pfx|key|keystore|mobileprovision)$/i;
const unsafeCharacters = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\uFFFD\\%?#:*"<>|]/u;

/** Validate decoded, relative public paths. A directory has no trailing slash. */
export function validatePreviewPath(path: string, directory = false): PreviewIssue | undefined {
  if (typeof path === 'string' && embeddedPreviewKey.test(path)) {
    return { path: '[hidden]', code: 'credentials', message: 'Remove private credentials from public paths.' };
  }
  if (typeof path !== 'string' || !path || path.length > PREVIEW_LIMITS.pathBytes ||
    encoder.encode(path).length > PREVIEW_LIMITS.pathBytes) {
    return {
      path: typeof path === 'string' ? path.slice(0, PREVIEW_LIMITS.pathBytes) : '.',
      code: 'path', message: 'Use a nonempty relative path of at most 512 UTF-8 bytes.',
    };
  }
  const parts = path.split('/');
  if (parts.length > PREVIEW_LIMITS.segments || unsafeCharacters.test(path) ||
    path.normalize('NFC') !== path || parts.some(part =>
      !part || part === '.' || part === '..' || part.trim() !== part || part.endsWith('.'),
    )) {
    return { path, code: 'path', message: 'Rename this entry using a relative NFC path with at most 20 segments and no URL delimiters or control characters.' };
  }
  if (parts.some(part => part.startsWith('.'))) {
    return { path, code: 'hidden', message: 'Remove hidden entries from the public output directory.' };
  }
  const file = directory ? undefined : parts.pop();
  if (parts.some(part => projectDirectories.has(part.toLowerCase())) || (file && projectFile.test(file))) {
    return { path, code: 'source', message: 'Choose a clean static build directory without project files, private folders or server code.' };
  }
  if (!file) {return;}
  if (credentialFile.test(file)) {
    return { path, code: 'credentials', message: 'Remove credential files from public output and rebuild.' };
  }
  if (configFile.test(file)) {
    return { path, code: 'config', message: 'Keep configuration and hosting directives outside the public directory.' };
  }
  if (/\.map(?:\.|$)/i.test(file)) {
    return { path, code: 'source-map', message: 'Build without source maps or keep them outside the public directory.' };
  }
  if (!previewContentType(file)) {
    return { path, code: 'file-type', message: 'Only static web assets are supported. Compile source files and remove unrelated files from this output.' };
  }
}
