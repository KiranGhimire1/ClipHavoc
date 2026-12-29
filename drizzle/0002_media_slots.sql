CREATE TABLE media_slots (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  video_url TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE TABLE media_files (
  id TEXT PRIMARY KEY NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK(byte_size>0),
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX media_slots_image ON media_slots(image_url);
--> statement-breakpoint
CREATE INDEX media_slots_video ON media_slots(video_url);
