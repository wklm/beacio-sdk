/**
 * A minimal Language Server Protocol client for the repo's TypeScript 7 native language server,
 * `tsc --lsp --stdio` from the `typescript` package that tsdown.config.ts also resolves for
 * declaration emit. It opens one file and returns the markdown hover text at given positions,
 * which is what an editor shows on hover. Used by tests/device-dts-docs.test.ts.
 *
 * Protocol: LSP base framing (Content-Length headers). Requests the server sends to the client
 * (configuration, capability registration) get a null result. Each request rejects after
 * REQUEST_TIMEOUT_MS with the method name, and when the server exits or fails to start; there is
 * no retry. An LSP error response rejects too, and hoverText() throws when a non-null hover result
 * has no `contents` or a contents part without a string value, so only a null result reads as
 * "no hover". If initialize fails, the session kills that child's own PID before it rethrows. close() sends shutdown and exit; if the
 * server has not exited EXIT_WAIT_MS later, it kills that child's own PID.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const REQUEST_TIMEOUT_MS = 30_000;
const EXIT_WAIT_MS = 5000;

interface HoverPosition {
  /** 0-based line. */
  readonly line: number;
  /** 0-based UTF-16 column. */
  readonly character: number;
}

export interface HoverSession {
  /** The hover's markdown text, or null when the server has no hover at that position. */
  hover(position: HoverPosition): Promise<string | null>;
  close(): Promise<void>;
}

interface LspMessage {
  readonly id?: number | string;
  readonly method?: string;
  readonly result?: unknown;
  readonly error?: { readonly code: number; readonly message: string };
}

interface Pending {
  readonly method: string;
  readonly resolve: (message: LspMessage) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/** bin/tsc of the `typescript` package this repo installs (TypeScript 7, native). */
function tscBin(): string {
  const req = createRequire(__filename);
  return join(dirname(req.resolve('typescript/package.json')), 'bin', 'tsc');
}

/**
 * A textDocument/hover result as text. LSP types the result `Hover | null`, and null means no
 * hover at that position. A Hover's `contents` is MarkupContent, a MarkedString or an array of
 * MarkedStrings. A non-null result throws when `contents` is missing (undefined included) or
 * when a part is neither a string nor an object with a string `value`, so such a protocol break
 * fails as a harness error instead of reading as "no hover". `kind` and `language` are not read.
 */
export function hoverText(result: unknown): string | null {
  if (result === null) {return null;}
  const broken = (what: string): Error => new Error(`LSP textDocument/hover: ${what}: ${JSON.stringify(result)}`);
  const contents = typeof result === 'object' ? (result as { contents?: unknown }).contents : undefined;
  if (contents === undefined) {throw broken('the result is neither null nor a Hover');}
  const part = (c: unknown): string => {
    if (typeof c === 'string') {return c;}
    const value = typeof c === 'object' && c !== null ? (c as { value?: unknown }).value : undefined;
    if (typeof value !== 'string') {throw broken('a contents part has no string value');}
    return value;
  };
  return Array.isArray(contents) ? contents.map(part).join('\n') : part(contents);
}

export async function openHoverSession(root: string, file: string, text: string): Promise<HoverSession> {
  const child = spawn(process.execPath, [tscBin(), '--lsp', '--stdio'], {
    cwd: root,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const pending = new Map<number, Pending>();
  let stderr = '';
  let buffer = Buffer.alloc(0);
  let nextId = 0;
  let exited = false;

  const failAll = (why: string): void => {
    for (const [id, p] of pending) {
      clearTimeout(p.timer);
      pending.delete(id);
      p.reject(new Error(`LSP ${p.method}: ${why}${stderr ? `; stderr: ${stderr}` : ''}`));
    }
  };
  const exitPromise = new Promise<void>((resolve) => {
    child.on('exit', (code, signal) => {
      exited = true;
      failAll(`tsc --lsp exited (${code ?? signal})`);
      resolve();
    });
  });
  child.on('error', (error) => failAll(`tsc --lsp failed to start: ${error.message}`));
  child.stdin.on('error', (error) => failAll(`write to tsc --lsp failed: ${error.message}`));
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });

  const send = (message: object): void => {
    const body = JSON.stringify({ jsonrpc: '2.0', ...message });
    child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  };

  child.stdout.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const separator = buffer.indexOf('\r\n\r\n');
      if (separator < 0) {return;}
      const header = /Content-Length: (\d+)/i.exec(buffer.subarray(0, separator).toString());
      if (!header) {
        failAll(`unframed server output: ${buffer.subarray(0, separator).toString()}`);
        child.kill();
        return;
      }
      const end = separator + 4 + Number(header[1]);
      if (buffer.length < end) {return;}
      const message = JSON.parse(buffer.subarray(separator + 4, end).toString()) as LspMessage;
      buffer = buffer.subarray(end);
      if (message.method !== undefined && message.id !== undefined) {
        send({ id: message.id, result: null });
      } else if (typeof message.id === 'number' && pending.has(message.id)) {
        const p = pending.get(message.id) as Pending;
        clearTimeout(p.timer);
        pending.delete(message.id);
        if (message.error) {p.reject(new Error(`LSP ${p.method} error ${message.error.code}: ${message.error.message}`));}
        else {p.resolve(message);}
      }
    }
  });

  // shutdown and exit take no params: the TS 7 server rejects `params: null` (InvalidParams).
  const request = (method: string, params?: unknown): Promise<LspMessage> =>
    new Promise((resolve, reject) => {
      if (exited) {
        reject(new Error(`LSP ${method}: tsc --lsp is not running`));
        return;
      }
      nextId += 1;
      const id = nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`LSP ${method} timed out after ${REQUEST_TIMEOUT_MS} ms`));
      }, REQUEST_TIMEOUT_MS);
      pending.set(id, { method, resolve, reject, timer });
      send(params === undefined ? { id, method } : { id, method, params });
    });
  const notify = (method: string, params?: unknown): void =>
    send(params === undefined ? { method } : { method, params });

  const rootUri = pathToFileURL(root).href;
  const uri = pathToFileURL(file).href;
  try {
    await request('initialize', {
      processId: process.pid,
      rootUri,
      workspaceFolders: [{ uri: rootUri, name: basename(root) }],
      capabilities: { textDocument: { hover: { contentFormat: ['markdown', 'plaintext'] } } },
    });
  } catch (error) {
    if (!exited) {child.kill();}
    throw error;
  }
  notify('initialized', {});
  notify('textDocument/didOpen', { textDocument: { uri, languageId: 'typescript', version: 1, text } });

  return {
    async hover(position) {
      const response = await request('textDocument/hover', { textDocument: { uri }, position });
      return hoverText(response.result);
    },
    async close() {
      if (!exited) {
        try {
          await request('shutdown');
          notify('exit');
        } finally {
          const timer = setTimeout(() => {
            if (!exited) {child.kill();}
          }, EXIT_WAIT_MS);
          await exitPromise;
          clearTimeout(timer);
        }
      }
    },
  };
}
