-- Rare-find alert state (scripts/alerts.ts). The alert step creates these itself with the same IF NOT EXISTS
-- statements; they are a migration too so the edge build (scripts/build-edge.ts) copies them to and from D1,
-- which only holds tables that migrations create.
CREATE TABLE IF NOT EXISTS alert_finds (
  find_id      TEXT PRIMARY KEY,
  route_key    TEXT NOT NULL,
  status       TEXT NOT NULL,
  detected_at  TEXT NOT NULL,
  closed_at    TEXT,
  close_reason TEXT,
  find_json    TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS alert_observations (
  obs_id     TEXT PRIMARY KEY,
  group_key  TEXT NOT NULL,
  price      REAL NOT NULL,
  first_seen TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS alert_observations_group ON alert_observations (group_key, first_seen);
