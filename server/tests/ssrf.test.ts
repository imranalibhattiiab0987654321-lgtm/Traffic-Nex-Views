import { describe, expect, it } from 'vitest';
import { SsrfBlockedError, safeFetch, validateAndPinTarget } from '../lib/ssrf.ts';

describe('SSRF safeFetch & IP validation', () => {
  it('blocks loopback, metadata, IPv6 ::1, decimal and octal IP forms', async () => {
    const blockedUrls = [
      'http://127.0.0.1/admin',
      'http://169.254.169.254/latest/meta-data',
      'http://[::1]:3000/',
      'http://2130706433/',
      'http://0177.0.0.1/',
      'http://0x7f000001/',
    ];
    for (const url of blockedUrls) {
      await expect(validateAndPinTarget(url)).rejects.toThrow(SsrfBlockedError);
    }
  });

  it('blocks DNS rebinding to private IP', async () => {
    await expect(
      validateAndPinTarget('https://rebind.example.com/hook', {
        lookupFn: async () => [{ address: '10.0.0.5', family: 4 }],
      }),
    ).rejects.toThrow(SsrfBlockedError);
  });

  it('revalidates redirects and blocks redirect to private IP', async () => {
    await expect(
      safeFetch('https://public.example.com/start', {
        lookupFn: async (host) => {
          if (host === 'public.example.com') return [{ address: '93.184.216.34', family: 4 }];
          return [{ address: '127.0.0.1', family: 4 }];
        },
        transportFn: async () => ({
          status: 302,
          headers: { location: 'http://127.0.0.1/internal' },
          body: Buffer.alloc(0),
        }),
      }),
    ).rejects.toThrow(SsrfBlockedError);
  });

  it('enforces 2 MB response size cap', async () => {
    await expect(
      safeFetch('https://public.example.com/huge', {
        lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
        transportFn: async () => ({
          status: 200,
          headers: {},
          body: Buffer.alloc(2 * 1024 * 1024 + 10),
        }),
      }),
    ).rejects.toThrow(SsrfBlockedError);
  });
});
