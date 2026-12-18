DROP TABLE IF EXISTS settings;

CREATE TABLE schedule_items_old (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  youtube_id TEXT NOT NULL,
  title TEXT NOT NULL,
  duration_seconds INTEGER NOT NULL CHECK (duration_seconds > 0),
  thumbnail_url TEXT NOT NULL,
  position INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO schedule_items_old
  (id, youtube_id, title, duration_seconds, thumbnail_url, position, created_at, updated_at)
SELECT id, youtube_id, title, duration_seconds, thumbnail_url,
       ROW_NUMBER() OVER (
         ORDER BY CASE grid WHEN 'day' THEN 0 WHEN 'night' THEN 1 ELSE 2 END, position ASC, id ASC
       ) - 1,
       created_at, updated_at
FROM schedule_items
WHERE duration_seconds > 0;

DROP TABLE schedule_items;
ALTER TABLE schedule_items_old RENAME TO schedule_items;
CREATE INDEX idx_schedule_items_position ON schedule_items(position);
