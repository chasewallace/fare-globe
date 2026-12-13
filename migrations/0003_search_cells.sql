-- Nightly search state (docs/search-plan.md). Kept between runs in the committed SQLite snapshot, so the
-- fill rotation (least-recently-checked first) carries across nights.

-- One row per searched cell. Sweep cells: kind='sweep', origin=WAS|BWI, dest_city='', month=YYYY-MM.
-- Fill cells: kind='fill', origin=WAS|BWI, dest_city=<city>, country=<cc>, month='' (all cached dates).
-- cell_key = '<kind>:<origin>:<dest_city or ->:<month or ->:<rt|ow>'.
CREATE TABLE IF NOT EXISTS search_cells (
  cell_key     TEXT    PRIMARY KEY,
  kind         TEXT    NOT NULL,
  origin       TEXT    NOT NULL,
  dest_city    TEXT    NOT NULL DEFAULT '',
  country      TEXT    NOT NULL DEFAULT '',
  month        TEXT    NOT NULL DEFAULT '',
  trip         TEXT    NOT NULL,           -- rt | ow
  last_checked TEXT,                       -- ISO UTC of the last call for this cell
  rows         INTEGER NOT NULL DEFAULT 0, -- fares returned by the last call
  best_price   REAL,                       -- cheapest fare in the last call
  best_depart  TEXT,
  best_return  TEXT,
  checks       INTEGER NOT NULL DEFAULT 0,
  empty_streak INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS search_cells_country ON search_cells (country, trip, last_checked);

-- One row per destination country: when the fill last searched it, and the best fares after the last export.
CREATE TABLE IF NOT EXISTS country_search (
  country      TEXT    PRIMARY KEY,
  last_checked TEXT,                       -- last fill call for any cell of this country
  checks       INTEGER NOT NULL DEFAULT 0, -- fill calls so far
  best_rt      REAL,
  best_ow      REAL,
  weak_rt      INTEGER NOT NULL DEFAULT 0,
  weak_ow      INTEGER NOT NULL DEFAULT 0,
  updated_at   TEXT
);
