-- Speed up authoritative online hand deduplication (`MatchRoom.recordAuthoritativeHandStats`)
-- via an exact index lookup on `hands(match_id)` instead of scanning `hands`.
CREATE INDEX IF NOT EXISTS hands_match_id ON hands(match_id);
