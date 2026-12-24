-- What the community replay list shows, filters and sorts by, so `GET /replays`
-- reads one small index instead of parsing every stored payload. Runs once
-- (`ALTER TABLE`); until then the Worker keeps reading the payloads.
ALTER TABLE replays ADD COLUMN hands_count INTEGER;
ALTER TABLE replays ADD COLUMN max_faan INTEGER;
ALTER TABLE replays ADD COLUMN mode TEXT;

-- SHA-256 of title and payload, so one conditional insert can reject a repeated
-- upload. It leaves the uploader out: no IP address is stored, hashed or not.
ALTER TABLE replays ADD COLUMN content_hash TEXT;

-- Same expressions as `REPLAY_HANDS_COUNT_SQL`, `REPLAY_MAX_FAAN_SQL` and
-- `REPLAY_MODE_SQL` in `src/replays.ts`.
UPDATE replays SET
  hands_count = COALESCE(
    CASE WHEN json_valid(payload) AND json_type(payload, '$.summary.handsCount') IN ('integer', 'real')
      THEN CAST(json_extract(payload, '$.summary.handsCount') AS INTEGER)
    END,
    CASE WHEN json_valid(payload) AND json_type(payload, '$.record.header.handsPlayed') IN ('integer', 'real')
      THEN CAST(json_extract(payload, '$.record.header.handsPlayed') AS INTEGER)
    END
  ),
  max_faan = COALESCE(
    CASE WHEN json_valid(payload) AND json_type(payload, '$.summary.maxFaan') IN ('integer', 'real')
      THEN CAST(json_extract(payload, '$.summary.maxFaan') AS INTEGER)
    END,
    CASE WHEN json_valid(payload) AND json_type(payload, '$.record.frames') = 'array'
      THEN (
        SELECT MAX(faan_val) FROM (
          SELECT CAST(json_extract(f.value, '$.state.lastResult.faan') AS INTEGER) AS faan_val
          FROM json_each(replays.payload, '$.record.frames') AS f
          WHERE json_extract(f.value, '$.state.lastResult.kind') = 'win'
          UNION ALL
          SELECT CAST(json_extract(e.value, '$.faan') AS INTEGER) AS faan_val
          FROM json_each(replays.payload, '$.record.frames') AS f,
               json_each(f.value, '$.events') AS e
          WHERE json_type(f.value, '$.events') = 'array'
            AND json_extract(e.value, '$.t') = 'won'
        )
      )
    END
  ),
  mode = COALESCE(
    CASE WHEN json_valid(payload) AND json_type(payload, '$.summary.mode') = 'text'
      THEN json_extract(payload, '$.summary.mode')
    END,
    CASE WHEN json_valid(payload) AND json_type(payload, '$.record.header.joinKind') = 'text'
      THEN json_extract(payload, '$.record.header.joinKind')
    END
  );

-- Holds every column the list reads. They sit behind the payload in the table,
-- so reading them from there means paging through the payload first.
CREATE INDEX IF NOT EXISTS idx_replays_list ON replays(
  created_at DESC, id DESC, views, size_bytes, title, hands_count, max_faan, mode
);
CREATE INDEX IF NOT EXISTS idx_replays_content_hash ON replays(content_hash, created_at);
