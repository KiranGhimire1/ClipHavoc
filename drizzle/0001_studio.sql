ALTER TABLE profiles ADD COLUMN studio_role TEXT CHECK (studio_role IN ('manager','client','clipper'));
--> statement-breakpoint
ALTER TABLE profiles ADD COLUMN verified INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0,1));
--> statement-breakpoint
ALTER TABLE profiles ADD COLUMN can_review INTEGER NOT NULL DEFAULT 0 CHECK (can_review IN (0,1));
--> statement-breakpoint
ALTER TABLE profiles ADD COLUMN discord TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE profiles ADD COLUMN member_email TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE campaigns ADD COLUMN manager_id TEXT REFERENCES profiles(id);
--> statement-breakpoint
ALTER TABLE campaigns ADD COLUMN client_id TEXT REFERENCES profiles(id);
--> statement-breakpoint
ALTER TABLE campaigns ADD COLUMN rate_minor INTEGER NOT NULL DEFAULT 0 CHECK (rate_minor >= 0);
--> statement-breakpoint
ALTER TABLE campaigns ADD COLUMN currency TEXT;
--> statement-breakpoint
CREATE INDEX campaigns_manager ON campaigns (manager_id, created_at);
--> statement-breakpoint
CREATE INDEX campaigns_client ON campaigns (client_id, created_at);
--> statement-breakpoint
CREATE TABLE tasks (
  id TEXT PRIMARY KEY NOT NULL,
  application_id TEXT NOT NULL REFERENCES applications(id),
  title TEXT NOT NULL,
  brief TEXT NOT NULL,
  rate_minor INTEGER NOT NULL CHECK (rate_minor >= 0),
  currency TEXT NOT NULL,
  started_at TEXT,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX tasks_application ON tasks (application_id);
--> statement-breakpoint
ALTER TABLE submissions ADD COLUMN task_id TEXT REFERENCES tasks(id);
--> statement-breakpoint
CREATE UNIQUE INDEX submissions_task ON submissions (task_id);
--> statement-breakpoint
ALTER TABLE submissions ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE submissions ADD COLUMN revision INTEGER NOT NULL DEFAULT 0 CHECK (revision IN (0,1));
--> statement-breakpoint
CREATE TABLE submission_reviews (
  id TEXT PRIMARY KEY NOT NULL,
  submission_id TEXT NOT NULL REFERENCES submissions(id),
  version INTEGER NOT NULL,
  reviewer_id TEXT NOT NULL,
  url TEXT NOT NULL,
  notes TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approved','rejected','revision')),
  feedback TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(submission_id,version)
);
--> statement-breakpoint
CREATE TABLE earnings (
  id TEXT PRIMARY KEY NOT NULL,
  submission_id TEXT NOT NULL UNIQUE REFERENCES submissions(id),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE payments (
  id TEXT PRIMARY KEY NOT NULL,
  earning_id TEXT NOT NULL UNIQUE REFERENCES earnings(id),
  reference TEXT NOT NULL DEFAULT '',
  paid_by TEXT,
  paid_at TEXT,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE campaign_reports (
  id TEXT PRIMARY KEY NOT NULL,
  campaign_id TEXT NOT NULL UNIQUE REFERENCES campaigns(id),
  summary TEXT NOT NULL,
  views INTEGER CHECK (views >= 0),
  engagements INTEGER CHECK (engagements >= 0),
  author_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE studio_audit (
  id TEXT PRIMARY KEY NOT NULL,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  campaign_id TEXT,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX studio_audit_campaign ON studio_audit (campaign_id,created_at);
--> statement-breakpoint
CREATE INDEX studio_audit_actor ON studio_audit (actor_id,created_at);
