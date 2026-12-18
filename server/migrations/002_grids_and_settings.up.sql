CREATE TABLE schedule_items_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  youtube_id TEXT NOT NULL,
  grid TEXT NOT NULL DEFAULT 'day' CHECK (grid IN ('day', 'night', 'live')),
  title TEXT NOT NULL,
  channel_title TEXT NOT NULL DEFAULT '',
  duration_seconds INTEGER NOT NULL,
  thumbnail_url TEXT NOT NULL,
  is_live INTEGER NOT NULL DEFAULT 0,
  embeddable INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (is_live = 1 OR duration_seconds > 0),
  UNIQUE (grid, youtube_id)
);

INSERT INTO schedule_items_new
  (id, youtube_id, grid, title, channel_title, duration_seconds, thumbnail_url,
   is_live, embeddable, enabled, position, created_at, updated_at)
SELECT id, youtube_id, 'day', title, '', duration_seconds, thumbnail_url,
       0, 1, 1, ROW_NUMBER() OVER (ORDER BY position ASC, id ASC) - 1, created_at, updated_at
FROM (
  SELECT *, ROW_NUMBER() OVER (PARTITION BY youtube_id ORDER BY position ASC, id ASC) AS rn
  FROM schedule_items
)
WHERE rn = 1;

DROP TABLE schedule_items;
ALTER TABLE schedule_items_new RENAME TO schedule_items;
CREATE INDEX idx_schedule_items_grid_position ON schedule_items(grid, position);

CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  day_start TEXT NOT NULL DEFAULT '07:00',
  night_start TEXT NOT NULL DEFAULT '18:30',
  sleep_start TEXT NOT NULL DEFAULT '20:30',
  child_name TEXT NOT NULL DEFAULT 'Augusto',
  pin_hash TEXT,
  mode TEXT NOT NULL DEFAULT 'auto' CHECK (mode IN ('auto', 'day', 'night', 'live', 'sleep')),
  mode_until INTEGER,
  clock_offset_sec INTEGER NOT NULL DEFAULT 0,
  muted INTEGER NOT NULL DEFAULT 0,
  sleep_after_current INTEGER NOT NULL DEFAULT 0,
  simulated_offset_ms INTEGER,
  version INTEGER NOT NULL DEFAULT 1
);

INSERT INTO settings (id) VALUES (1);
