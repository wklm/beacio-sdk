import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import type { PreviewFile } from '../../preview/format.js';
import type { PreviewTransport } from './preview-api.js';
import { ShareError } from './share-errors.js';

const quickUrl = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com\/?$/;

// Cloudflared emits its URL in a log table before the connector starts. Parse complete,
// bounded lines only. Never return log text or accept a prefix of a different origin.
export function announcement(streams: ReadonlyArray<Readable>, signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    let candidate: string | undefined;
    let registered = false;
    let timer: NodeJS.Timeout | undefined;
    let remaining = 128 * 1024;
    const readers: Array<() => void> = [];
    function finish() {
      clearTimeout(timer);
      for (const detach of readers) {detach();}
      signal.removeEventListener('abort', failed);
      if (candidate) {resolve(candidate);}
      else {reject(new ShareError('connector_failed', true));}
    }
    function failed() {
      candidate = undefined;
      finish();
    }
    function line(text: string) {
      if (text.includes('Registered tunnel connection')) {registered = true;}
      for (const token of text.split(/[|\s]+/)) {
        if (!quickUrl.test(token)) {continue;}
        const url = new URL(token).href;
        if (candidate && candidate !== url) {return failed();}
        candidate = url;
      }
      if (!candidate) {return;}
      if (registered) {finish();}
      // Older versions do not announce registration. Give the connector time before the single GET.
      else {timer ??= setTimeout(finish, 2000);}
    }
    if (signal.aborted) {failed(); return;}
    signal.addEventListener('abort', failed, { once: true });
    for (const stream of streams) {
      let pending = '';
      const receive = (chunk: Buffer) => {
        remaining -= chunk.length;
        if (remaining < 0) {failed(); return;}
        const lines = (pending + chunk.toString('utf8')).split('\n');
        pending = lines.pop() ?? '';
        if (pending.length > 8192) {failed(); return;}
        for (const value of lines) {
          if (value.length > 8192) {failed(); return;}
          line(value);
        }
      };
      stream.on('data', receive);
      readers.push(() => {
        stream.off('data', receive);
        stream.resume();
      });
    }
  });
}

export async function verifyPage(url: string, index: PreviewFile, transport: PreviewTransport, signal: AbortSignal) {
  let response: Response | undefined;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    response = await transport(url, {
      method: 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { Accept: 'text/html', 'Accept-Encoding': 'identity' }, signal,
    });
    const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
    if (response.status !== 200 || response.redirected || response.url !== url || type !== 'text/html' || !response.body) {
      throw new ShareError('verification_failed', true);
    }
    const hash = createHash('sha256');
    let count = 0;
    reader = response.body.getReader();
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {break;}
      count += chunk.value.length;
      if (count > index.size) {throw new ShareError('verification_failed', true);}
      hash.update(chunk.value);
    }
    if (count !== index.size || hash.digest('hex') !== index.sha256) {throw new ShareError('verification_failed', true);}
  } catch {
    throw new ShareError('verification_failed', true);
  } finally {
    const body = reader ?? response?.body;
    if (body) {void body.cancel().catch(() => {});}
  }
}
