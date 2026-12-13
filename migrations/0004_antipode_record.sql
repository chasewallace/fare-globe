-- Antipode progress (src/antipode-progress.ts): the best-so-far record, the closest any complete DC round
-- trip has got to the antipode and the day it was first seen. One row (id = 1). Never pruned: fares and
-- price_history age out after 120 days, this row is how the record outlives them.
CREATE TABLE IF NOT EXISTS antipode_record (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  km          REAL    NOT NULL, -- great-circle km from the closest destination airport to the antipode
  price_usd   REAL    NOT NULL, -- cheapest complete round trip seen at that distance on reached_on
  origin      TEXT    NOT NULL, -- DC airport or city code
  dest_city   TEXT    NOT NULL,
  dest_airport TEXT,            -- null when the record came from price_history (city-level)
  depart_date TEXT,
  return_date TEXT,
  reached_on  TEXT    NOT NULL, -- UTC day the trip was first seen at this distance
  updated_at  TEXT    NOT NULL
);
