-- Live prices (Audit 4, 3.3). One row per reserved search; one row per answer; one row per tracked trip.
-- The build must never copy or write back these three tables: see LIVE_TABLES in scripts/build-edge.ts.
CREATE TABLE IF NOT EXISTS live_spend (
  id  TEXT PRIMARY KEY,
  at  INTEGER NOT NULL,                                       -- ms
  who TEXT NOT NULL CHECK (who IN ('tap','build','rail')),
  key TEXT NOT NULL,                                          -- the search, same text as live_answers.key
  n   INTEGER NOT NULL CHECK (n > 0)                          -- searches it costs
);
CREATE INDEX IF NOT EXISTS live_spend_at ON live_spend (at);
CREATE TABLE IF NOT EXISTS live_answers (
  key        TEXT PRIMARY KEY,                                -- op + route + dates + nights + adults + filters
  op         TEXT NOT NULL CHECK (op IN ('list','returns','sellers','calendar','sweep','rail')),
  checked_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,                                   -- 1 h: list, returns, sellers, rail. 24 h: calendar, sweep
  body       TEXT NOT NULL                                    -- compact JSON: every flight, not only the cheapest
);
CREATE TABLE IF NOT EXISTS watches (
  id TEXT PRIMARY KEY, query TEXT NOT NULL, below_usd REAL NOT NULL, first_usd REAL, last_usd REAL,
  last_checked TEXT, next_check TEXT NOT NULL, ends_on TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('on','paused','ended'))
);
