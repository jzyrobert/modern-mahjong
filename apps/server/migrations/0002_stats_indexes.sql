-- Secondary indexes for `/stats/summary` range and retention queries.
-- `visits` is `WITHOUT ROWID` keyed on `(day, player)`, so `newPlayers`
-- (`SELECT MIN(day) FROM visits GROUP BY player`) previously scanned the
-- entire table history on every summary request.
CREATE INDEX IF NOT EXISTS visits_player_day ON visits(player, day);

-- Speed up mode-filtered range queries (`soloOutcomes`, `tutorials`, `botMixes`,
-- and per-mode hand aggregations).
CREATE INDEX IF NOT EXISTS hands_mode_day ON hands(mode, day);
CREATE INDEX IF NOT EXISTS matches_mode_day ON matches(mode, day);
