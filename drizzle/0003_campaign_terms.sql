CREATE TABLE campaign_terms (
  campaign_id TEXT PRIMARY KEY REFERENCES campaigns(id),
  budget_minor INTEGER NOT NULL CHECK(budget_minor >= 25000),
  funded_minor INTEGER NOT NULL DEFAULT 0 CHECK(funded_minor >= 0 AND funded_minor <= budget_minor),
  platforms TEXT NOT NULL,
  reward_model TEXT NOT NULL CHECK(reward_model IN ('fixed','cpm','hybrid')),
  cpm_minor INTEGER NOT NULL DEFAULT 0 CHECK(cpm_minor >= 0),
  max_clips INTEGER NOT NULL CHECK(max_clips > 0),
  max_earnings_minor INTEGER NOT NULL CHECK(max_earnings_minor > 0),
  publisher TEXT NOT NULL CHECK(publisher IN ('clipper','client','agency'))
);
--> statement-breakpoint
CREATE TABLE campaign_funding (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaign_terms(campaign_id),
  amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
  reference TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  UNIQUE(campaign_id,reference)
);
--> statement-breakpoint
CREATE TABLE clip_view_reviews (
  submission_id TEXT PRIMARY KEY REFERENCES submissions(id),
  eligible_views INTEGER NOT NULL CHECK(eligible_views >= 0),
  recorded_by TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE platform_thresholds (
  platform TEXT PRIMARY KEY,
  minimum_minor INTEGER NOT NULL CHECK(minimum_minor >= 25000)
);
