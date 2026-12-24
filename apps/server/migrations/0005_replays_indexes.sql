-- Composite indexes for community replay sorting (`GET /replays?sort=recent|views`).
CREATE INDEX IF NOT EXISTS idx_replays_created_at ON replays(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_replays_views ON replays(views DESC, created_at DESC, id DESC);
