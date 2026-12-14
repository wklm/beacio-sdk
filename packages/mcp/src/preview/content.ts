import { PREVIEW_LIMITS, previewContentType } from './format.js';
import type { PreviewIssue, PreviewTarget } from './format.js';
import { embeddedPreviewKey } from './grant.js';
import { hasPublicFormRestriction } from './public-forms.js';

// Only report the file and remedy. Never return matches, snippets or parser errors.
const privateKey = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/;
const secretAssignment = /(?:^|[^a-z0-9])(?:api[_-]?key|client[_-]?secret|secret(?:[_-]?(?:key|access[_-]?key))?|private[_-]?key|password|passwd|(?:access|refresh|auth|api|bearer)[_-]?token)['"]?\s*[:=]\s*['"`][^'"`\s]+['"`]/i;
const secretParameter = /(?:^|[?&#])(?:[a-z0-9]+_)*(?:token|api[_-]?key|secret|password)=[a-z0-9+/_=.~-]{8,}/im;
const tokenLiteral = /['"]token['"]\s*:\s*['"][a-z0-9+/_=.~-]{16,}['"]/i;
const bearer = /\b(?:Basic|Bearer)\s+[a-z0-9+/_=.~-]{16,}/i;
const embeddedCredentials = /(?:https?|postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^:/@\s]+:[^/@\s]+@/i;
const inlineMap = /\bsourceMappingURL\s*=\s*['"]?data:/i;
const sourceMap = (text: string) => /"sources"\s*:\s*\[/.test(text) &&
  (/"mappings"\s*:/.test(text) || /"sourcesContent"\s*:/.test(text));

/**
 * Catch common accidental disclosures, including text saved under a binary
 * extension. An arbitrary static asset can still contain private data.
 */
export function validatePreviewContent(
  path: string, bytes: Uint8Array, target: PreviewTarget = 'offline',
): PreviewIssue | undefined {
  if (bytes.byteLength > PREVIEW_LIMITS.fileBytes) {
    return { path, code: 'file-size', message: 'Reduce this asset to at most 10 MiB.' };
  }
  const type = previewContentType(path);
  const isText = type?.endsWith('charset=utf-8') === true;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: isText }).decode(bytes);
  } catch {
    return { path, code: 'encoding', message: 'Save this text asset as UTF-8 and rebuild.' };
  }
  if (isText && text.includes('\0')) {
    return { path, code: 'encoding', message: 'Check the file type and remove null bytes from text assets.' };
  }
  if (privateKey.test(text) || embeddedPreviewKey.test(text) || secretAssignment.test(text) || secretParameter.test(text) ||
    tokenLiteral.test(text) || bearer.test(text) || embeddedCredentials.test(text)) {
    return { path, code: 'credentials', message: 'Review this file for embedded credentials. Remove private values before sharing the build.' };
  }
  if (inlineMap.test(text) || sourceMap(text)) {
    return { path, code: 'source-map', message: 'Disable inline source maps and remove map data from the public build.' };
  }
  if (path === 'index.html' && !/<[a-z][\w:-]*(?:\s|\/?>)/i.test(text)) {
    return { path, code: 'entry', message: 'Provide a complete static index.html with an HTML element in the output directory.' };
  }
  if (target !== 'offline' && type?.startsWith('text/html;') && hasPublicFormRestriction(text)) {
    return {
      path, code: 'public-form',
      message: 'Public beacio previews cannot collect passwords or payment card details. Keep this build private or use an approved HTTPS host that permits these fields.',
    };
  }
}
