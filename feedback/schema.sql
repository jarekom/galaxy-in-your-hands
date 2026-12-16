CREATE TABLE IF NOT EXISTS feedback_quotas (
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  used INTEGER NOT NULL,
  PRIMARY KEY (day, kind)
);

CREATE TABLE IF NOT EXISTS feedback_submissions (
  id TEXT PRIMARY KEY,
  digest TEXT NOT NULL,
  issue_number INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS feedback_verifications (
  id TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  review_used INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS feedback_verifications_expiry ON feedback_verifications (expires_at);
