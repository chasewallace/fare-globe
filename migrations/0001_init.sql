-- Fare Globe D1 schema.
-- Conventions: dates are 'YYYY-MM-DD' strings, instants are ISO-8601 UTC strings.
-- return_date = '' means one-way (SQLite treats NULLs in a primary key as distinct, which would break upserts;
-- the TS layer maps '' <-> null). airline = '' when the endpoint does not report it; stops = -1 when unknown.

-- One row per distinct fare. Newer observations of the same key overwrite price/found_at, so the table is
-- the union of every pull (old fares are kept, not replaced by an empty later pull) and ages out by found_at.
CREATE TABLE IF NOT EXISTS fares (
  origin_city     TEXT    NOT NULL,
  dest_city       TEXT    NOT NULL,
  depart_date     TEXT    NOT NULL,
  return_date     TEXT    NOT NULL DEFAULT '',
  airline         TEXT    NOT NULL DEFAULT '',
  stops           INTEGER NOT NULL DEFAULT -1,
  market          TEXT    NOT NULL,
  price_usd       REAL    NOT NULL,
  found_at        TEXT    NOT NULL, -- found_at (v2/latest) or search_date (v3 link), day granularity for the latter
  pulled_at       TEXT    NOT NULL,
  origin_airport  TEXT,
  dest_airport    TEXT,
  depart_at       TEXT,             -- full local timestamp with offset when known
  duration_to_min INTEGER,          -- outbound flight time, used to compute arrival date
  source          TEXT    NOT NULL, -- out_seed | in_seed | out_catchall | in_catchall | route
  link            TEXT,
  PRIMARY KEY (origin_city, dest_city, depart_date, return_date, airline, stops, market)
);
CREATE INDEX IF NOT EXISTS fares_dest_month ON fares (dest_city, depart_date);
CREATE INDEX IF NOT EXISTS fares_found ON fares (found_at);

-- Refresh state per pullable unit (a seed query or a route).
CREATE TABLE IF NOT EXISTS route_state (
  route_key      TEXT    PRIMARY KEY, -- e.g. out_seed:WAS:2027-01:ow, route:LON:WAS
  kind           TEXT    NOT NULL,
  origin         TEXT,
  destination    TEXT,
  month          TEXT,
  one_way        INTEGER,
  market         TEXT    NOT NULL DEFAULT 'us',
  value          REAL    NOT NULL DEFAULT 1,
  last_pulled    TEXT,
  empty_streak   INTEGER NOT NULL DEFAULT 0,
  next_due       TEXT,
  volatility     REAL    NOT NULL DEFAULT 1,
  last_min_price REAL,
  pulls          INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS route_state_due ON route_state (next_due);

-- Requests sent per UTC day, split scheduled vs on-demand reserve.
CREATE TABLE IF NOT EXISTS call_ledger (
  day       TEXT    PRIMARY KEY,
  scheduled INTEGER NOT NULL DEFAULT 0,
  reserve   INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT
);

-- Today's planned queue and how far the cron invocations have got through it.
CREATE TABLE IF NOT EXISTS pull_cursor (
  day        TEXT    PRIMARY KEY,
  queue_json TEXT    NOT NULL,
  cursor     INTEGER NOT NULL DEFAULT 0
);

-- Candidate open-jaw city pairs (ordered: fly into a_city, fly home from b_city).
CREATE TABLE IF NOT EXISTS city_pairs (
  a_city TEXT    NOT NULL,
  b_city TEXT    NOT NULL,
  km     INTEGER NOT NULL,
  PRIMARY KEY (a_city, b_city)
);

-- Nightly join output.
CREATE TABLE IF NOT EXISTS combos (
  a_city          TEXT    NOT NULL,
  b_city          TEXT    NOT NULL,
  month           TEXT    NOT NULL, -- outbound departure month YYYY-MM
  kind            TEXT    NOT NULL, -- real | estimate | none
  total_usd       REAL,
  out_price_usd   REAL,
  in_price_usd    REAL,
  out_date        TEXT,
  in_date         TEXT,
  out_airline     TEXT,
  in_airline      TEXT,
  out_market      TEXT,
  in_market       TEXT,
  flexible_dates  INTEGER NOT NULL DEFAULT 0,
  estimate        INTEGER NOT NULL DEFAULT 0,
  age_days        INTEGER,
  stale           INTEGER NOT NULL DEFAULT 0,
  label           TEXT    NOT NULL,
  km              INTEGER,
  computed_at     TEXT    NOT NULL,
  PRIMARY KEY (a_city, b_city, month)
);
CREATE INDEX IF NOT EXISTS combos_month_total ON combos (month, total_usd);

-- Cheapest international outbound fare per country per month (globe layer).
CREATE TABLE IF NOT EXISTS country_best (
  country     TEXT NOT NULL,
  month       TEXT NOT NULL,
  price_usd   REAL NOT NULL,
  dest_city   TEXT NOT NULL,
  trip        TEXT NOT NULL, -- OW | RT
  depart_date TEXT NOT NULL,
  return_date TEXT,
  airline     TEXT,
  age_days    INTEGER,
  stale       INTEGER NOT NULL DEFAULT 0,
  computed_at TEXT NOT NULL,
  PRIMARY KEY (country, month)
);
