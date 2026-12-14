-- Edge pulls (docs/edge-pulls.md). Only used when the Cloudflare Worker pulls into D1 and Vercel builds from
-- D1 (DATA_SOURCE=d1). The nightly SQLite path never writes these tables; they stay empty there.
--
-- Who writes what: the build (scripts/build-edge.ts) plans pull_queue and reads + deletes raw_pulls. The
-- Worker (src/worker.ts) claims queue rows, fetches each URL as it is, stores the body untouched in
-- raw_pulls and counts calls in edge_calls. The Worker never parses a fare and never plans.

-- What to pull next, in order. url is the full Travelpayouts URL WITHOUT the token (the Worker adds the
-- X-Access-Token header). job_json is the RouteState or search cell the build needs to file the answer.
CREATE TABLE IF NOT EXISTS pull_queue (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  day         TEXT    NOT NULL, -- UTC day the plan is for; older days are dropped by the next build
  seq         INTEGER NOT NULL, -- order inside the day
  job_key     TEXT    NOT NULL,
  url         TEXT    NOT NULL,
  job_json    TEXT    NOT NULL,
  claimed_at  TEXT              -- set by the Worker when it takes the row
);
CREATE INDEX IF NOT EXISTS pull_queue_next ON pull_queue (day, claimed_at, seq);

-- One row per Travelpayouts response, body as text. Deleted by the build once filed into fares.
CREATE TABLE IF NOT EXISTS raw_pulls (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  job_key    TEXT    NOT NULL,
  job_json   TEXT    NOT NULL,
  url        TEXT    NOT NULL,
  status     INTEGER NOT NULL,  -- HTTP status; 0 = network error
  body       TEXT    NOT NULL,
  pulled_at  TEXT    NOT NULL,
  calls      INTEGER NOT NULL DEFAULT 1
);

-- Calls the Worker sent per UTC day (its own hard cap reads this, never the build's call_ledger).
CREATE TABLE IF NOT EXISTS edge_calls (
  day   TEXT    PRIMARY KEY,
  calls INTEGER NOT NULL DEFAULT 0
);

-- Small key/value state: last deploy hook, hooks per day, back-off after a 429, last build.
CREATE TABLE IF NOT EXISTS edge_state (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
