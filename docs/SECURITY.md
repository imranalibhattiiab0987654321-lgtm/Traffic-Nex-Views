# Security Architecture & Verification

- **Headers**: Helmet CSP (no inline script execution), HSTS, `X-Frame-Options: DENY` / `frame-ancestors 'none'`.
- **Field Encryption**: AES-256-GCM with explicit key ID prefix (`k1:<iv_hex>:<tag_hex>:<cipher_hex>`) for stored credentials.
- **Internal Signatures**: HMAC-SHA256 over `${timestamp}.${rawBody}` with 300s clock skew window and single-use nonce tracking.
- **SSRF Protection**: `safeFetch` blocks `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `100.64.0.0/10`, `::1`, `fc00::/7`, `fe80::/10`, and obfuscated IP notations.
- **Privacy**: Collector reads visitor IP transiently to compute `HMAC-SHA256(daily_salt, site_id|ip|user_agent)` and discards raw IP before storage.
