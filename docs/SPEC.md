# TrafficNex Technical Specification (Sections 1–9)

## 1. Platform Overview & Architecture
TrafficNex is a full-stack traffic intelligence, verified safe proxy operations, multi-device fingerprint matrix, cryptographic security verification, campaign routing, and AI operations suite.

- **Frontend**: React 19, Vite, TypeScript (strict), Tailwind CSS v4, TanStack Query, React Router, Zod, Lucide Icons, `vite-plugin-pwa`.
- **Backend**: Node 20+, Express, TypeScript (strict), Zod, Pino (with sensitive field redaction), Helmet (strict CSP), `express-rate-limit`, `@google/genai`, `isbot`, `qrcode`.
- **Persistence**: PostgreSQL migrations (`server/db/migrations/`) with automatic resilient local workspace store fallback when `DATABASE_URL` is not provisioned.

## 2. API Conventions
- Base path: `/api/v1`. JSON only.
- Every route validates `params`, `query`, and `body` with Zod schemas and returns the unified error shape:
  `{ error: { code, message, details?, requestId } }`.
- Auth: `Authorization: Bearer` token verified server-side on every protected request. Roles: `owner`, `admin`, `analyst`, `viewer` (deny by default; site membership scoped).
- Public routes only: `GET /health`, `POST /api/collect`, `GET /tn.js`, `GET /r/:slug`, `GET /status/:slug`, `GET|POST /hb/:token`.
- Internal routes under `/api/internal/*` verify HMAC-SHA256 signature over `timestamp + "." + body` with `INTERNAL_HMAC_SECRET`, a 5-minute window, and an `internal_nonces` replay table.
- Live updates use Server-Sent Events (SSE) via short-lived single-use tickets (`POST /api/v1/realtime/ticket`, `GET /api/v1/realtime/stream?ticket=...`), never passing tokens in URLs.
- Every privileged write appends a SHA-256 hash-chained `audit_log` row.

## 3. Security Baseline
- Helmet with strict CSP (no inline scripts), HSTS, `frame-ancestors 'none'`.
- CORS: same-origin/app-origin for admin API; registered-site origins only for `/api/collect` and `/tn.js`.
- JSON body limit: 100 KB (`2 KB` for `/api/collect`; multimodal AI attachments handled via dedicated limit on `/api/v1/ai/*`).
- Parameterized queries only; React escaping only.
- Rate limits per IP, user, and site.
- AES-256-GCM field encryption with key rotation ID (`keyId:iv:tag:ciphertext`) for stored credentials/tokens (write-only via API).
- Pino redaction for `authorization`, `cookie`, `token`, `password`, `secret`, `key`.
- `safeFetch` for ALL outbound requests to user-supplied hosts:
  - `http:` / `https:` only
  - DNS resolution before socket connection, rejecting loopback, link-local, private, and cloud metadata ranges (`127.0.0.1`, `169.254.169.254`, `::1`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7`, `fe80::/10`, IPv4-mapped IPv6, decimal/octal/hex forms)
  - Pin resolved IP on outbound connection (preventing DNS rebinding)
  - Revalidate each redirect up to 5 hops
  - 10s timeout, 2 MB response cap
- Daily-rotating salt (`HMAC-SHA256(daily_salt, site_id|ip|user_agent)`) for visitor hashes; no cookies or localStorage in `tn.js`; honour DNT and GPC.

## 4. UI & Design Baseline
- Mobile-first, dark-first (`#0B0F17` canvas, `#111826` surface, `#172033` surface-2, `#243049` border, `#E6EAF2` text, `#93A0B8` muted, `#7C8CFF` primary, `#2DD4BF` accent), light mode supported (>= 4.5:1 contrast).
- Installable PWA with bottom navigation (`<640px`), icon rail (`640px–1023px`), collapsible sidebar (`1024px+`).
- Plus Jakarta Sans for UI, JetBrains Mono for code/data with tabular numerals (`tabular-nums`).
- Every data screen implements loading skeleton, empty state with next action, error state with retry + requestId, and offline awareness.
- Every chart includes a hidden accessible data table and one-line text summary.
