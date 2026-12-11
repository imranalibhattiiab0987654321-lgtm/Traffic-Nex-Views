const TOKEN_STORAGE_KEY = 'tn_auth_token';

function readStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

let authTokenMemory: string | null = readStoredToken();
let unauthorizedListener: (() => void) | null = null;

export function setUnauthorizedListener(listener: (() => void) | null) {
  unauthorizedListener = listener;
}

export function setAuthToken(token: string | null) {
  authTokenMemory = token;
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / privacy mode restrictions
  }
}

export function getAuthToken(): string | null {
  return authTokenMemory;
}

export function normalizeUrlInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export class ApiClientError extends Error {
  readonly code: string;
  readonly requestId: string;
  readonly status: number;

  constructor(status: number, code: string, message: string, requestId: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

const TRANSIENT_STATUSES = new Set([408, 429, 502, 503, 504]);

function isIdempotentRequest(path: string, method: string): boolean {
  const upper = method.toUpperCase();
  if (upper === 'GET' || upper === 'HEAD') return true;
  return (
    path.startsWith('/api/v1/sessions/confirm-browser-load') ||
    path.startsWith('/api/v1/diagnostics/speed-scale') ||
    path.startsWith('/api/v1/realtime/ticket')
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const canRetry = isIdempotentRequest(path, method);
  const maxAttempts = canRetry ? 3 : 1;

  let lastError: unknown;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const sentToken = authTokenMemory;
    const headers = new Headers(init?.headers ?? {});
    if (!headers.has('Content-Type') && init?.body) {
      headers.set('Content-Type', 'application/json');
    }
    if (sentToken) {
      headers.set('Authorization', `Bearer ${sentToken}`);
    }

    const timeoutController = !init?.signal ? new AbortController() : null;
    const timeoutId = timeoutController
      ? setTimeout(() => timeoutController.abort(), 15_000)
      : null;

    let res: Response;
    try {
      res = await fetch(path, {
        ...init,
        headers,
        signal: init?.signal ?? timeoutController?.signal,
      });
    } catch (networkErr) {
      lastError = networkErr;
      if (attempt < maxAttempts - 1) {
        await sleep(300 * (attempt + 1) + Math.round(Math.random() * 150));
        continue;
      }
      throw new ApiClientError(0, 'NETWORK_ERROR', 'Temporary connection hiccup. Retrying automatically...', 'network');
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
    }

    if (TRANSIENT_STATUSES.has(res.status) && attempt < maxAttempts - 1) {
      const retryAfterSec = Number(res.headers.get('retry-after') || '0');
      const delayMs =
        retryAfterSec > 0 && retryAfterSec <= 5
          ? retryAfterSec * 1000
          : 400 * (attempt + 1) + Math.round(Math.random() * 200);
      await sleep(delayMs);
      continue;
    }

    if (res.status === 204) {
      return undefined as T;
    }

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('image/svg+xml')) {
      const svg = await res.text();
      if (!res.ok) {
        if (res.status === 401 && sentToken && !path.startsWith('/api/v1/auth/')) {
          unauthorizedListener?.();
        }
        throw new ApiClientError(res.status, 'SVG_ERROR', 'Failed to fetch SVG', 'unknown');
      }
      return svg as unknown as T;
    }

    const rawText = await res.text();
    if (!rawText) {
      if (!res.ok) {
        if (res.status === 401 && sentToken && !path.startsWith('/api/v1/auth/')) {
          unauthorizedListener?.();
        }
        throw new ApiClientError(res.status, 'EMPTY_ERROR', `Request failed (${res.status})`, 'unknown');
      }
      return undefined as T;
    }

    let json: ({ error?: { code?: string; message?: string; requestId?: string } } & T) | null = null;
    if (contentType.includes('application/json') || rawText.trimStart().startsWith('{') || rawText.trimStart().startsWith('[')) {
      try {
        json = JSON.parse(rawText) as { error?: { code?: string; message?: string; requestId?: string } } & T;
      } catch {
        json = null;
      }
    }

    if (!res.ok) {
      if (res.status === 401 && sentToken && !path.startsWith('/api/v1/auth/')) {
        unauthorizedListener?.();
      }
      const err = json?.error;
      throw new ApiClientError(
        res.status,
        err?.code ?? 'API_ERROR',
        err?.message ?? (json ? `Request failed (${res.status})` : `Server temporarily returned HTTP ${res.status}. Please retry in a moment.`),
        err?.requestId ?? 'unknown',
      );
    }

    if (!json) {
      if (attempt < maxAttempts - 1) {
        await sleep(350 * (attempt + 1));
        continue;
      }
      throw new ApiClientError(
        res.status,
        'INVALID_JSON_RESPONSE',
        'Unexpected HTML/non-JSON response from server. Please refresh or retry.',
        'unknown',
      );
    }

    return json;
  }

  throw lastError instanceof Error
    ? lastError
    : new ApiClientError(0, 'NETWORK_ERROR', 'Request could not complete cleanly', 'unknown');
}
