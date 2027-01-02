-- How far each player got on a day, for the "Where players leave" table on `/stats`.
-- `step` is 'visit', 'table', 'deal', 'discard' or 'hand'; 'lesson' stands apart.
-- `mode` is '' for a visit. Visits from data centres and bot browsers are kept out
-- of the other tables and counted here as 'filtered'.
CREATE TABLE IF NOT EXISTS funnel (
  day TEXT NOT NULL,
  player TEXT NOT NULL,
  mode TEXT NOT NULL,
  step TEXT NOT NULL,
  PRIMARY KEY (day, player, mode, step)
) WITHOUT ROWID;
