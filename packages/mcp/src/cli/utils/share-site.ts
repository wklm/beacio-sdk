import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { PREVIEW_LIMITS, validatePreviewPath } from '../../preview/format.js';
import type { PreviewFile } from '../../preview/format.js';
import type { Snapshot } from './preview-json.js';
import { ShareError } from './share-errors.js';

const headers = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Cloudflare-CDN-Cache-Control': 'no-store',
  'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'bluetooth=(self)',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-Robots-Tag': 'noindex, nofollow, noarchive, nosnippet',
};

interface Asset {
  file: PreviewFile;
  data: Uint8Array;
}

function navigation(request: IncomingMessage) {
  const mode = request.headers['sec-fetch-mode'];
  const dest = request.headers['sec-fetch-dest'];
  if ((mode && mode !== 'navigate') || (dest && dest !== 'document')) {return false;}
  const accept = request.headers.accept;
  if (!accept) {return mode === 'navigate' || dest === 'document';}
  return accept.toLowerCase().split(',').some(item => {
    const [format, ...params] = item.split(';');
    return format.trim() === 'text/html' && params.every(param => {
      const [name, value] = param.split('=');
      return name.trim() !== 'q' || (Number(value) > 0 && Number(value) <= 1);
    });
  });
}

function fail(response: ServerResponse) {
  response.writeHead(404, headers);
  response.end();
}

// Resolve only in the approved in-memory map. No filesystem reads, directory listings or proxying.
function serve(request: IncomingMessage, response: ServerResponse, files: ReadonlyMap<string, Asset>, spa: boolean) {
  if ((request.method !== 'GET' && request.method !== 'HEAD') ||
    request.headers.host !== '127.0.0.1:' + request.socket.localPort ||
    request.headers.authorization !== undefined || request.headers['service-worker'] !== undefined ||
    String(request.headers['sec-fetch-dest']).toLowerCase() === 'serviceworker') {return fail(response);}

  const target = request.url ?? '';
  const [raw] = target.split('?', 1);
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.length > 3 * PREVIEW_LIMITS.pathBytes + 2 ||
      /%2f/i.test(raw)) {return fail(response);}
  let path: string;
  try {path = decodeURIComponent(raw.slice(1));} catch {return fail(response);}
  const route = path.endsWith('/') ? path.slice(0, -1) : path;
  const issue = route ? validatePreviewPath(route, true) : undefined;
  if (issue && issue.code !== 'source') {return fail(response);}
  let asset = files.get(path);
  if (!asset) {
    asset = files.get(route ? route + '/index.html' : 'index.html');
    if (asset && route && !path.endsWith('/')) {
      response.writeHead(307, { ...headers, Location: raw + '/' + target.slice(raw.length) });
      response.end();
      return;
    }
  }
  if (!asset && spa && !route.slice(route.lastIndexOf('/') + 1).includes('.') && navigation(request)) {
    asset = files.get('index.html');
  }
  if (!asset) {return fail(response);}
  response.writeHead(200, {
    ...headers, 'Content-Type': asset.file.type, 'Content-Length': asset.file.size,
  });
  response.end(request.method === 'HEAD' ? undefined : asset.data);
}

export async function listen(snapshot: Snapshot, approval: string) {
  const bytes = snapshot.bytes();
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (sha256 !== snapshot.sha256 || sha256 !== approval) {throw new ShareError('digest_mismatch');}
  // packPreview v1 has a four-byte big-endian header length, JSON manifest and contiguous assets.
  let offset = 4 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, false);
  const files = new Map<string, Asset>();
  for (const file of snapshot.manifest.files) {
    files.set(file.path, { file, data: bytes.subarray(offset, offset + file.size) });
    offset += file.size;
  }
  const index = files.get('index.html')?.file;
  if (!index || offset !== bytes.byteLength) {throw new ShareError('invalid_build');}
  let serving = true;
  const server = createServer({ headersTimeout: 10_000, requestTimeout: 10_000 }, (req, res) => {
    if (serving) {serve(req, res, files, snapshot.manifest.spa);}
    else {fail(res);}
  });
  server.maxConnections = 128;
  // Hold the port until the connector has stopped. No other local app can inherit its public route.
  const stopServing = () => {
    serving = false;
    server.closeAllConnections();
  };
  const close = () => {
    server.close();
    server.closeAllConnections();
  };
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen({ host: '127.0.0.1', port: 0, exclusive: true }, () => {
        server.off('error', reject);
        resolve();
      });
    });
    const address = server.address();
    if (!address || typeof address === 'string') {throw new ShareError('local_error');}
    return { server, close, stopServing, host: '127.0.0.1:' + address.port, index };
  } catch (error) {
    close();
    throw error;
  }
}

export type ShareSite = Awaited<ReturnType<typeof listen>>;
