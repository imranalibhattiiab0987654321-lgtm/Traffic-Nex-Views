-- Migration 002: Collector, Sessions, Rollups
CREATE TABLE IF NOT EXISTS daily_salts (
  salt_date DATE PRIMARY KEY,
  salt_value TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS web_sessions (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  visitor_hash TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT 'XX',
  quality TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS events (
  id BIGSERIAL PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  visitor_hash TEXT NOT NULL,
  event_name TEXT NOT NULL,
  path TEXT NOT NULL,
  referrer TEXT,
  country TEXT NOT NULL DEFAULT 'XX',
  quality TEXT NOT NULL,
  reasons TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rollup_hourly (
  site_id TEXT NOT NULL,
  hour_bucket TIMESTAMPTZ NOT NULL,
  valid_count INTEGER NOT NULL DEFAULT 0,
  suspicious_count INTEGER NOT NULL DEFAULT 0,
  bot_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (site_id, hour_bucket)
);

CREATE TABLE IF NOT EXISTS rollup_page_hourly (
  site_id TEXT NOT NULL,
  hour_bucket TIMESTAMPTZ NOT NULL,
  path TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (site_id, hour_bucket, path)
);
