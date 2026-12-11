# Privacy & Data Minimization

- **Zero Cookies in Tracker**: `tn.js` uses zero cookies and zero persistent browser storage unless an administrator sets `tn_ignore`.
- **Daily Salt Hashing**: Raw visitor IPs are converted into `HMAC-SHA256(daily_salt, site_id|ip|user_agent)` and immediately discarded.
- **DNT & GPC**: Respects `navigator.doNotTrack === "1"` and `navigator.globalPrivacyControl === true` when enabled per site.
