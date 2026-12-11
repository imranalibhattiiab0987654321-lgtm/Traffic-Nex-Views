import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

export class SsrfBlockedError extends Error {
  readonly code = 'SSRF_BLOCKED';
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

export function parseIpv4Int(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let result = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    result = (result << 8) | n;
  }
  return result >>> 0;
}

export function normalizeObfuscatedHost(hostname: string): string | null {
  const clean = hostname.replace(/^\[|\]$/g, '').trim();
  if (/^\d+$/.test(clean)) {
    const val = Number(clean);
    if (val >= 0 && val <= 0xffffffff) {
      return `${(val >>> 24) & 255}.${(val >>> 16) & 255}.${(val >>> 8) & 255}.${val & 255}`;
    }
  }
  if (/^0x[0-9a-fA-F]+$/.test(clean)) {
    const val = Number.parseInt(clean, 16);
    if (val >= 0 && val <= 0xffffffff) {
      return `${(val >>> 24) & 255}.${(val >>> 16) & 255}.${(val >>> 8) & 255}.${val & 255}`;
    }
  }
  const segments = clean.split('.');
  if (segments.length >= 2 && segments.length <= 4 && segments.every((s) => /^(0x[0-9a-fA-F]+|0[0-7]*|\d+)$/.test(s))) {
    const parsedNums = segments.map((s) => {
      if (s.startsWith('0x') || s.startsWith('0X')) return Number.parseInt(s, 16);
      if (s.length > 1 && s.startsWith('0')) return Number.parseInt(s, 8);
      return Number.parseInt(s, 10);
    });
    if (parsedNums.some((n) => Number.isNaN(n) || n < 0)) return null;
    if (segments.length === 4 && parsedNums.every((n) => n <= 255)) {
      return parsedNums.join('.');
    }
    if (segments.length === 2 && parsedNums[0] <= 255 && parsedNums[1] <= 0xffffff) {
      const b1 = (parsedNums[1] >>> 16) & 255;
      const b2 = (parsedNums[1] >>> 8) & 255;
      const b3 = parsedNums[1] & 255;
      return `${parsedNums[0]}.${b1}.${b2}.${b3}`;
    }
    if (segments.length === 3 && parsedNums[0] <= 255 && parsedNums[1] <= 255 && parsedNums[2] <= 0xffff) {
      const b2 = (parsedNums[2] >>> 8) & 255;
      const b3 = parsedNums[2] & 255;
      return `${parsedNums[0]}.${parsedNums[1]}.${b2}.${b3}`;
    }
  }
  return null;
}

export function isBlockedIp(rawIp: string): boolean {
  const ip = rawIp.replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice(7);
    if (net.isIPv4(mapped)) {
      return isBlockedIp(mapped);
    }
    const hexParts = mapped.split(':');
    if (hexParts.length === 2) {
      const hi = Number.parseInt(hexParts[0], 16);
      const lo = Number.parseInt(hexParts[1], 16);
      if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
        const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
        return isBlockedIp(ipv4);
      }
    }
  }

  if (net.isIPv4(ip)) {
    const num = parseIpv4Int(ip);
    if (num === null) return true;
    const ranges: Array<[number, number]> = [
      [0x00000000, 0x00ffffff], // 0.0.0.0/8
      [0x0a000000, 0x0affffff], // 10.0.0.0/8
      [0x64400000, 0x647fffff], // 100.64.0.0/10 (CGNAT)
      [0x7f000000, 0x7fffffff], // 127.0.0.0/8 (loopback)
      [0xa9fe0000, 0xa9feffff], // 169.254.0.0/16 (link-local & metadata 169.254.169.254)
      [0xac100000, 0xac1fffff], // 172.16.0.0/12
      [0xc0000000, 0xc00000ff], // 192.0.0.0/24
      [0xc0a80000, 0xc0a8ffff], // 192.168.0.0/16
      [0xc6120000, 0xc613ffff], // 198.18.0.0/15
      [0xe0000000, 0xffffffff], // multicast & reserved
    ];
    return ranges.some(([start, end]) => num >= start && num <= end);
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // fc00::/7 ULA
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) return true; // fe80::/10 link-local
    if (ip.startsWith('ff')) return true; // multicast
    return false;
  }

  return true;
}

export interface SafeLookupResult {
  address: string;
  family: 4 | 6;
}

export type LookupFn = (hostname: string) => Promise<SafeLookupResult[]>;

const defaultLookup: LookupFn = async (hostname: string) => {
  const results = await dns.lookup(hostname, { all: true, verbatim: true });
  return results.map((r) => ({ address: r.address, family: r.family as 4 | 6 }));
};

export async function validateAndPinTarget(
  rawUrl: string,
  options?: { allowedHosts?: string[]; lookupFn?: LookupFn },
): Promise<{ url: URL; pinnedIp: string; family: 4 | 6 }> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SsrfBlockedError('Invalid URL syntax');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SsrfBlockedError(`Unsupported protocol ${url.protocol}`);
  }

  if (url.username || url.password) {
    throw new SsrfBlockedError('Credentials in URL are prohibited');
  }

  const rawHost = url.hostname.toLowerCase();
  if (!rawHost) {
    throw new SsrfBlockedError('Missing hostname');
  }

  if (rawHost === 'localhost' || rawHost.endsWith('.localhost') || rawHost.endsWith('.internal')) {
    throw new SsrfBlockedError(`Blocked reserved hostname: ${rawHost}`);
  }

  if (options?.allowedHosts && options.allowedHosts.length > 0) {
    const allowed = options.allowedHosts.some(
      (h) => rawHost === h.toLowerCase() || rawHost.endsWith(`.${h.toLowerCase()}`),
    );
    if (!allowed) {
      throw new SsrfBlockedError(`Host ${rawHost} is not in verified domain allowlist`);
    }
  }

  const deobfuscated = normalizeObfuscatedHost(rawHost);
  if (deobfuscated) {
    if (isBlockedIp(deobfuscated)) {
      throw new SsrfBlockedError(`Blocked private/reserved IP address: ${deobfuscated}`);
    }
    return { url, pinnedIp: deobfuscated, family: 4 };
  }

  const stripped = rawHost.replace(/^\[|\]$/g, '');
  if (net.isIP(stripped)) {
    if (isBlockedIp(stripped)) {
      throw new SsrfBlockedError(`Blocked private/reserved IP address: ${stripped}`);
    }
    return { url, pinnedIp: stripped, family: net.isIPv6(stripped) ? 6 : 4 };
  }

  const lookupFn = options?.lookupFn ?? defaultLookup;
  const resolved = await lookupFn(rawHost);
  if (!resolved || resolved.length === 0) {
    throw new SsrfBlockedError(`DNS resolution returned no records for ${rawHost}`);
  }

  for (const rec of resolved) {
    if (isBlockedIp(rec.address)) {
      throw new SsrfBlockedError(`DNS resolved to blocked IP address: ${rec.address}`);
    }
  }

  return { url, pinnedIp: resolved[0].address, family: resolved[0].family };
}

export interface SafeFetchOptions {
  method?: 'GET' | 'HEAD' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  allowedHosts?: string[];
  lookupFn?: LookupFn;
  transportFn?: (
    target: { url: URL; pinnedIp: string; family: 4 | 6 },
    init: { method: string; headers: Record<string, string>; body?: string; timeoutMs: number },
  ) => Promise<{ status: number; headers: Record<string, string>; body: Buffer }>;
}

export interface SafeFetchResult {
  status: number;
  finalUrl: string;
  pinnedIp: string;
  headers: Record<string, string>;
  bodyText: string;
  byteLength: number;
}

async function nodePinnedTransport(
  target: { url: URL; pinnedIp: string; family: 4 | 6 },
  init: { method: string; headers: Record<string, string>; body?: string; timeoutMs: number },
  maxBytes: number,
): Promise<{ status: number; headers: Record<string, string>; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const isHttps = target.url.protocol === 'https:';
    const mod = isHttps ? https : http;
    const req = mod.request(
      {
        hostname: target.url.hostname,
        port: target.url.port || (isHttps ? 443 : 80),
        path: `${target.url.pathname}${target.url.search}`,
        method: init.method,
        headers: {
          'User-Agent': 'TrafficNex-SafeFetch/1.0',
          ...init.headers,
        },
        lookup: (_host, opts, cb) => {
          if (typeof opts === 'function') {
            (opts as (err: NodeJS.ErrnoException | null, address: string, family: number) => void)(
              null,
              target.pinnedIp,
              target.family,
            );
            return;
          }
          if (opts && (opts as { all?: boolean }).all) {
            (cb as unknown as (
              err: NodeJS.ErrnoException | null,
              addresses: Array<{ address: string; family: number }>,
            ) => void)(null, [{ address: target.pinnedIp, family: target.family }]);
          } else {
            cb(null, target.pinnedIp, target.family);
          }
        },
        servername: isHttps ? target.url.hostname : undefined,
        timeout: init.timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > maxBytes) {
            req.destroy(new SsrfBlockedError(`Response exceeded ${maxBytes} byte limit`));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          const outHeaders: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === 'string') outHeaders[k.toLowerCase()] = v;
            else if (Array.isArray(v)) outHeaders[k.toLowerCase()] = v.join(', ');
          }
          resolve({
            status: res.statusCode ?? 0,
            headers: outHeaders,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error(`safeFetch timed out after ${init.timeoutMs}ms`));
    });
    req.on('error', reject);
    if (init.body) {
      req.write(init.body);
    }
    req.end();
  });
}

export async function safeFetch(rawUrl: string, options: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxBytes = options.maxBytes ?? 2 * 1024 * 1024;
  const maxRedirects = options.maxRedirects ?? 5;

  let currentUrl = rawUrl;
  let redirects = 0;

  while (true) {
    const pinned = await validateAndPinTarget(currentUrl, {
      allowedHosts: options.allowedHosts,
      lookupFn: options.lookupFn,
    });

    const resp = options.transportFn
      ? await options.transportFn(pinned, {
          method: options.method ?? 'GET',
          headers: options.headers ?? {},
          body: options.body,
          timeoutMs,
        })
      : await nodePinnedTransport(
          pinned,
          {
            method: options.method ?? 'GET',
            headers: options.headers ?? {},
            body: options.body,
            timeoutMs,
          },
          maxBytes,
        );

    if (resp.body.length > maxBytes) {
      throw new SsrfBlockedError(`Response exceeded ${maxBytes} byte limit`);
    }

    if ([301, 302, 303, 307, 308].includes(resp.status) && resp.headers.location) {
      if (redirects >= maxRedirects) {
        throw new SsrfBlockedError(`Exceeded maximum redirect count (${maxRedirects})`);
      }
      redirects += 1;
      currentUrl = new URL(resp.headers.location, pinned.url).toString();
      continue;
    }

    return {
      status: resp.status,
      finalUrl: pinned.url.toString(),
      pinnedIp: pinned.pinnedIp,
      headers: resp.headers,
      bodyText: resp.body.toString('utf8'),
      byteLength: resp.body.length,
    };
  }
}
