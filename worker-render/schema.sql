CREATE TABLE IF NOT EXISTS qualifications (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  authority TEXT NOT NULL,
  url_slug TEXT NOT NULL,
  publication_status TEXT NOT NULL,
  license_status TEXT NOT NULL,
  planned_sessions_json TEXT NOT NULL,
  curriculum_json TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  registry_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  qual TEXT NOT NULL REFERENCES qualifications(id),
  session INTEGER NOT NULL,
  status TEXT NOT NULL,
  question_count INTEGER NOT NULL,
  published_count INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  grading_excluded_count INTEGER NOT NULL DEFAULT 0,
  excluded_question_ids_json TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (qual, session)
);
CREATE INDEX IF NOT EXISTS sessions_public ON sessions(qual, status, session);
CREATE TABLE IF NOT EXISTS questions (
  qid TEXT PRIMARY KEY,
  qual TEXT NOT NULL,
  session INTEGER NOT NULL,
  block TEXT NOT NULL,
  number INTEGER NOT NULL,
  code TEXT NOT NULL,
  code_prefixed TEXT NOT NULL,
  has_figure INTEGER NOT NULL,
  has_explanation INTEGER NOT NULL,
  publication_status TEXT NOT NULL,
  revision INTEGER NOT NULL,
  FOREIGN KEY (qual, session) REFERENCES sessions(qual, session)
);
CREATE INDEX IF NOT EXISTS questions_session ON questions(qual, session);
CREATE INDEX IF NOT EXISTS questions_lookup ON questions(number, block, session, qual);
CREATE TABLE IF NOT EXISTS revisions (
  scope TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS object_manifest (
  object_key TEXT PRIMARY KEY,
  sha256 TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS session_manifest (
  qual TEXT NOT NULL,
  session INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  PRIMARY KEY (qual, session),
  FOREIGN KEY (qual, session) REFERENCES sessions(qual, session)
);
CREATE INDEX IF NOT EXISTS questions_qual_lookup ON questions(qual, number, block, session);
