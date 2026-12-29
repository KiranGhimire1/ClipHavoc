CREATE TABLE profiles (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('creator','clipper')),
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE campaigns (
  id TEXT PRIMARY KEY NOT NULL,
  creator_id TEXT NOT NULL REFERENCES profiles(id),
  title TEXT NOT NULL,
  brief TEXT NOT NULL,
  source_url TEXT NOT NULL,
  platform TEXT NOT NULL,
  budget TEXT NOT NULL,
  deadline TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open','closed')),
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX campaigns_owner ON campaigns (creator_id, created_at);
--> statement-breakpoint
CREATE TABLE applications (
  id TEXT PRIMARY KEY NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id),
  clipper_id TEXT NOT NULL REFERENCES profiles(id),
  message TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','accepted','declined')),
  created_at TEXT NOT NULL,
  UNIQUE (campaign_id, clipper_id)
);
--> statement-breakpoint
CREATE INDEX applications_clipper ON applications (clipper_id, created_at);
--> statement-breakpoint
CREATE TABLE submissions (
  id TEXT PRIMARY KEY NOT NULL,
  campaign_id TEXT NOT NULL,
  clipper_id TEXT NOT NULL,
  url TEXT NOT NULL,
  notes TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected')),
  feedback TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (campaign_id, url),
  FOREIGN KEY (campaign_id, clipper_id) REFERENCES applications(campaign_id, clipper_id)
);
--> statement-breakpoint
CREATE INDEX submissions_clipper ON submissions (clipper_id, created_at);
--> statement-breakpoint
CREATE TABLE content (
  id TEXT PRIMARY KEY NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('portfolio','blog','faq')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  category TEXT NOT NULL,
  url TEXT NOT NULL,
  image TEXT NOT NULL,
  published INTEGER NOT NULL CHECK (published IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE inquiries (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX inquiries_email ON inquiries (email,created_at);
