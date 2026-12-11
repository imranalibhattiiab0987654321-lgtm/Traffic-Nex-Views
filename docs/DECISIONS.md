# Architectural Decisions Log

## ADR-001: Dual Persistence Engine (PostgreSQL Schema + Resilient Local Workspace Store)
- **Context**: The platform must run cleanly out-of-the-box in preview sandboxes without requiring an external PostgreSQL daemon to boot, while providing production SQL migrations and parameterized query discipline.
- **Decision**: Maintain full SQL migrations in `server/db/migrations/` and a typed repository layer (`server/db/store.ts`) that uses PostgreSQL when `DATABASE_URL` is configured and falls back cleanly to a structured in-memory/stateful workspace store with pre-seeded verified sites, 120+ proxies, 60+ device profiles, and hash-chained audit entries.

## ADR-002: Server-Side Gemini AI Integration
- **Context**: The AI Assistant answers general, technical, multilingual (English/Urdu/Roman Urdu), and multimedia (screenshot/video) queries while keeping `GEMINI_API_KEY` strictly on the server.
- **Decision**: Expose `POST /api/v1/ai/chat` on Express using `@google/genai` (`gemini-4-hydrogen`) with `User-Agent: 'aistudio-build'` and workspace context grounding.

## ADR-003: Strict SSRF Guard (`safeFetch`) with IP Pinning
- **Context**: Proxy health verification, site ownership `.well-known` checks, and URL diagnostics accept user-provided hostnames/URLs.
- **Decision**: Resolve DNS first via `dns.lookup`, validate every IP against loopback, private, link-local, multicast, carrier-grade NAT, and IPv4-mapped IPv6 ranges (plus decimal/octal/hex IP normalization), pin the resolved IP on connection, enforce max 5 redirects (each re-validated), 10 s timeout, and 2 MB cap.

## ADR-004: Cryptographic Hash-Chained Audit Log
- **Context**: Every privileged write must be tamper-evident.
- **Decision**: Each audit record computes `entryHash = SHA-256(prevHash + "|" + timestamp + "|" + actorId + "|" + action + "|" + resource + "|" + detailsJson)`. `/api/v1/audit/verify` recomputes the entire chain and reports breaks immediately.
