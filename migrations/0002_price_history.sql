-- Price history for the deal flag ("X% below usual": >= 25% below the route median, >= 5 observations
-- spanning >= 14 days). One row per route per UTC day: the cheapest price seen that day.
-- route_key = '<origin_city>-<dest_city>-<ow|rt>'. Pruned after 120 days with the rest of the snapshot.
CREATE TABLE IF NOT EXISTS price_history (
  route_key TEXT NOT NULL,
  day       TEXT NOT NULL,
  min_price REAL NOT NULL,
  PRIMARY KEY (route_key, day)
);
