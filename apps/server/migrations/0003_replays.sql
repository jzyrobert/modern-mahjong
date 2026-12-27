-- Cloud replay share links (`POST /replays`, `GET /replays/:id`).
-- Stored in the same D1 database (`STATS` binding) as play statistics.
CREATE TABLE IF NOT EXISTS replays (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  size_bytes INTEGER NOT NULL,
  title TEXT,
  payload TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS replays_created_at ON replays(created_at);
