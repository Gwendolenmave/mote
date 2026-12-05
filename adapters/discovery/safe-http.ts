import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';

export type FetchCompleteness = 'complete' | 'truncated' | 'incomplete' | 'unsupported';

export interface SafeFetchLimits {
  maxRedirects: number;
  maxTransferBytes: number;
  maxDecodedBytes: number;
  maxTextChars: number;
  connectTimeoutMs: number;
  inactivityTimeoutMs: number;
  totalTimeoutMs: number;
}

export interface SafeFetchReceipt {
  originalUrl: string;
  finalUrl: string;
  redirectChain: string[];
  statusCode: number;
  contentType: string | null;
  contentEncoding: string | null;
  transferBytes: number;
  decodedBytes: number;
  text: string;
  completeness: FetchCompleteness;
}

export class SafeHttpError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = 'SafeHttpError';
  }
}

const DEFAULT_LIMITS: SafeFetchLimits = {
  maxRedirects: 5,
  maxTransferBytes: 2 * 1024 * 1024,
  maxDecodedBytes: 4 * 1024 * 1024,
  maxTextChars: 200_000,
  connectTimeoutMs: 5_000,
  inactivityTimeoutMs: 10_000,
  totalTimeoutMs: 20_000,
};

const ALLOWED_CONTENT_TYPES = new Set([
  'text/html',
  'text/plain',
  'application/xhtml+xml',
  'application/json',
  'application/rss+xml',
  'application/atom+xml',
  'application/xml',
  'text/xml',
]);

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, part) => ((acc << 8) | Number(part)) >>> 0, 0);
}

function inV4(ip: string, base: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

function normalizeIpv6(ip: string): string[] {
  const [left = '', right = ''] = ip.toLowerCase().split('::');
  const leftParts = left ? left.split(':') : [];
  const rightParts = right ? right.split(':') : [];
  const missing = 8 - leftParts.length - rightParts.length;
  return [...leftParts, ...Array(Math.max(0, missing)).fill('0'), ...rightParts].map((p) => p.padStart(4, '0'));
}

export function isPublicIp(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const blocked: Array<[string, number]> = [
      ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
      ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
      ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
      ['224.0.0.0', 4], ['240.0.0.0', 4],
    ];
    return !blocked.some(([base, bits]) => inV4(address, base, bits));
  }
  if (family === 6) {
    const parts = normalizeIpv6(address);
    const first = Number.parseInt(parts[0] ?? '0', 16);
    if (address === '::' || address === '::1') return false;
    if ((first & 0xfe00) === 0xfc00) return false;
    if ((first & 0xffc0) === 0xfe80) return false;
    if ((first & 0xff00) === 0xff00) return false;
    if (address.toLowerCase().startsWith('::ffff:')) {
      const mapped = address.slice(7);
      return isIP(mapped) === 4 && isPublicIp(mapped);
    }
    return true;
  }
  return false;
}

export async function resolvePublicHost(hostname: string): Promise<Array<{ address: string; family: 4 | 6 }>> {
  const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (normalized === 'localhost' || normalized.endsWith('.localhost')) {
    throw new SafeHttpError('blocked_host', `blocked hostname: ${hostname}`);
  }
  if (normalized === '169.254.169.254' || normalized === 'metadata.google.internal') {
    throw new SafeHttpError('blocked_metadata', `blocked metadata target: ${hostname}`);
  }
  const literalFamily = isIP(normalized);
  const answers = literalFamily
    ? [{ address: normalized, family: literalFamily as 4 | 6 }]
    : await dnsLookup(normalized, { all: true, verbatim: true });
  if (answers.length === 0) throw new SafeHttpError('dns_empty', `no DNS answers for ${hostname}`);
  const checked = answers.map((answer) => ({ address: answer.address, family: answer.family as 4 | 6 }));
  if (checked.some((answer) => !isPublicIp(answer.address))) {
    throw new SafeHttpError('blocked_address', `hostname resolved to non-public address: ${hostname}`);
  }
  return checked;
}

/**
 * DNS-pin lookup honoring Node's lookup contract: when the resolver passes
 * `{ all: true }` (as http/https.request does), the callback must receive
 * an address array, not a bare string — otherwise Node fails the dial with
 * `Invalid IP address: undefined` even though the pinned address is valid.
 */
export function pinnedLookup(pinned: { address: string; family: 4 | 6 }) {
  return (
    _hostname: string,
    opts: unknown,
    callback: (
      error: NodeJS.ErrnoException | null,
      address: string | Array<{ address: string; family: number }>,
      family: number,
    ) => void,
  ): void => {
    const all = typeof opts === "object" && opts !== null && (opts as { all?: unknown }).all === true;
    if (all) {
      callback(null, [{ address: pinned.address, family: pinned.family }], pinned.family);
      return;
    }
    callback(null, pinned.address, pinned.family);
  };
}

function parseTarget(raw: string): URL {
  let url: URL;
  try { url = new URL(raw); } catch { throw new SafeHttpError('invalid_url', `invalid URL: ${raw}`); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SafeHttpError('blocked_scheme', `unsupported scheme: ${url.protocol}`);
  }
  if (url.username || url.password) throw new SafeHttpError('userinfo_forbidden', 'URL userinfo is forbidden');
  return url;
}

function decoderFor(encoding: string | null) {
  switch ((encoding ?? '').trim().toLowerCase()) {
    case '': case 'identity': return null;
    case 'gzip': return createGunzip();
    case 'deflate': return createInflate();
    case 'br': return createBrotliDecompress();
    default: throw new SafeHttpError('unsupported_encoding', `unsupported content-encoding: ${encoding}`);
  }
}

function contentTypeBase(value: string | undefined): string | null {
  return value ? value.split(';', 1)[0]!.trim().toLowerCase() : null;
}

export async function safeFetch(rawUrl: string, options: { limits?: Partial<SafeFetchLimits>; signal?: AbortSignal } = {}): Promise<SafeFetchReceipt> {
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const original = parseTarget(rawUrl);
  const redirectChain: string[] = [];
  const startedAt = Date.now();
  let current = original;

  for (let hop = 0; ; hop += 1) {
    if (hop > limits.maxRedirects) throw new SafeHttpError('too_many_redirects', 'redirect limit exceeded');
    if (options.signal?.aborted) throw new SafeHttpError('aborted', 'request aborted');
    if (Date.now() - startedAt >= limits.totalTimeoutMs) throw new SafeHttpError('total_timeout', 'total timeout exceeded');

    const answers = await resolvePublicHost(current.hostname);
    const pinned = answers[0]!;
    const remainingTotal = Math.max(1, limits.totalTimeoutMs - (Date.now() - startedAt));
    const result = await requestOnce(current, pinned, limits, remainingTotal, options.signal);

    if (result.redirect) {
      const next = parseTarget(new URL(result.redirect, current).toString());
      redirectChain.push(next.toString());
      current = next;
      continue;
    }
    return {
      originalUrl: original.toString(), finalUrl: current.toString(), redirectChain,
      statusCode: result.statusCode, contentType: result.contentType, contentEncoding: result.contentEncoding,
      transferBytes: result.transferBytes, decodedBytes: result.decodedBytes, text: result.text,
      completeness: result.completeness,
    };
  }
}

async function requestOnce(
  url: URL,
  pinned: { address: string; family: 4 | 6 },
  limits: SafeFetchLimits,
  remainingTotalMs: number,
  signal?: AbortSignal,
): Promise<{ redirect?: string; statusCode: number; contentType: string | null; contentEncoding: string | null; transferBytes: number; decodedBytes: number; text: string; completeness: FetchCompleteness }> {
  return await new Promise((resolve, reject) => {
    let settled = false;
    const client = url.protocol === 'https:' ? https : http;
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(totalTimer);
      reject(error instanceof SafeHttpError ? error : new SafeHttpError('network_error', String(error)));
    };
    const totalTimer = setTimeout(() => {
      req.destroy();
      fail(new SafeHttpError('total_timeout', 'total timeout exceeded'));
    }, remainingTotalMs);

    const req = client.request({
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || undefined,
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      headers: { 'user-agent': 'Mote/0.1', accept: 'text/html,text/plain,application/xhtml+xml,application/json,application/rss+xml,application/atom+xml,application/xml;q=0.8' },
      lookup: pinnedLookup(pinned),
      servername: url.protocol === 'https:' ? url.hostname : undefined,
    }, (res) => {
      const statusCode = res.statusCode ?? 0;
      const location = res.headers.location;
      if (statusCode >= 300 && statusCode < 400 && location) {
        res.resume();
        settled = true;
        clearTimeout(totalTimer);
        resolve({ redirect: location, statusCode, contentType: null, contentEncoding: null, transferBytes: 0, decodedBytes: 0, text: '', completeness: 'complete' });
        return;
      }

      const type = contentTypeBase(res.headers['content-type']);
      const encoding = typeof res.headers['content-encoding'] === 'string' ? res.headers['content-encoding'] : null;
      if (type === null || !ALLOWED_CONTENT_TYPES.has(type)) {
        res.destroy();
        settled = true;
        clearTimeout(totalTimer);
        resolve({ statusCode, contentType: type, contentEncoding: encoding, transferBytes: 0, decodedBytes: 0, text: '', completeness: 'unsupported' });
        return;
      }

      let transferBytes = 0;
      let decodedBytes = 0;
      let truncated = false;
      const chunks: Buffer[] = [];
      const decoder = decoderFor(encoding);
      const source = decoder ?? res;
      const finishTruncated = () => {
        if (settled) return;
        settled = true;
        clearTimeout(totalTimer);
        const decoded = Buffer.concat(chunks).toString('utf8');
        resolve({ statusCode, contentType: type, contentEncoding: encoding, transferBytes, decodedBytes, text: decoded.slice(0, limits.maxTextChars), completeness: 'truncated' });
      };

      res.on('data', (chunk: Buffer) => {
        transferBytes += chunk.length;
        if (transferBytes > limits.maxTransferBytes) {
          truncated = true;
          res.destroy();
          if (decoder) decoder.destroy();
          finishTruncated();
        }
      });
      res.setTimeout(limits.inactivityTimeoutMs, () => res.destroy(new SafeHttpError('inactivity_timeout', 'response stalled')));
      if (decoder) {
        res.on('error', (error) => decoder.destroy(error));
        res.pipe(decoder);
      }
      source.on('data', (chunk: Buffer) => {
        decodedBytes += chunk.length;
        if (decodedBytes > limits.maxDecodedBytes) {
          truncated = true;
          source.destroy(new SafeHttpError('decoded_limit', 'decoded byte limit exceeded'));
          return;
        }
        chunks.push(chunk);
      });
      source.on('end', () => {
        if (settled) return;
        settled = true;
        clearTimeout(totalTimer);
        const decoded = Buffer.concat(chunks).toString('utf8');
        const textTruncated = decoded.length > limits.maxTextChars;
        resolve({ statusCode, contentType: type, contentEncoding: encoding, transferBytes, decodedBytes, text: decoded.slice(0, limits.maxTextChars), completeness: truncated || textTruncated ? 'truncated' : 'complete' });
      });
      source.on('error', (error) => {
        if (error instanceof SafeHttpError && error.code === 'decoded_limit') {
          finishTruncated();
          return;
        }
        fail(error);
      });
    });

    const connectTimer = setTimeout(() => {
      req.destroy();
      fail(new SafeHttpError('connect_timeout', 'connect timeout exceeded'));
    }, Math.min(limits.connectTimeoutMs, remainingTotalMs));
    req.on('socket', (socket) => {
      if (!socket.connecting) clearTimeout(connectTimer);
      else socket.once(url.protocol === 'https:' ? 'secureConnect' : 'connect', () => clearTimeout(connectTimer));
    });
    req.on('error', (error) => { clearTimeout(connectTimer); fail(error); });
    if (signal) {
      const abort = () => { req.destroy(); fail(new SafeHttpError('aborted', 'request aborted')); };
      if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true });
    }
    req.end();
  });
}
