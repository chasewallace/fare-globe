-- Trip builder watches (docs/trip-builder-spec.md §6.4). A saved trip is trips/<id>.json on main; these
-- tables hold what the nightly learned about it. Kept between runs in the committed SQLite snapshot.

-- One row per saved trip per ET day: the best complete real-fare total that night (NULL = no trip could be
-- fully priced from real fares) and the engine's key for that itinerary.
CREATE TABLE IF NOT EXISTS trip_history (
  trip_id        TEXT NOT NULL,
  day            TEXT NOT NULL,     -- YYYY-MM-DD, America/New_York
  best_total_usd REAL,
  itinerary_key  TEXT,
  PRIMARY KEY (trip_id, day)
);

-- Watch state per saved trip. baseline_usd ratchets down only when an alert goes out; a rise never raises it.
CREATE TABLE IF NOT EXISTS trip_watch (
  trip_id         TEXT PRIMARY KEY,
  baseline_usd    REAL,
  last_alert_day  TEXT,             -- ET date of the last alert sent (at most one per trip per day)
  expires_on      TEXT NOT NULL,    -- latest possible first departure; the watch stops after it
  status          TEXT NOT NULL,    -- active | expired | paused
  alert_below_usd REAL,             -- the "Alert below $X" line (Chase's own value when the spec sets one)
  updated_at      TEXT
);
