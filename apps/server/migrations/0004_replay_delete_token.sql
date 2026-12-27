-- Per-replay authenticated deletion token hash (`DELETE /replays/:id`).
-- Stores SHA-256(deleteToken) hex so raw delete tokens are never persisted in D1.
ALTER TABLE replays ADD COLUMN delete_token_hash TEXT;
