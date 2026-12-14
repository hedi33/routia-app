CREATE TABLE IF NOT EXISTS users (
  email TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  spec TEXT DEFAULT '',
  region TEXT DEFAULT '',
  salt TEXT NOT NULL,
  pwh TEXT NOT NULL,
  founder INTEGER DEFAULT 1,
  created INTEGER NOT NULL,
  fails INTEGER DEFAULT 0,
  locked_until INTEGER DEFAULT 0,
  sync TEXT DEFAULT '{}',
  sync_at INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
  th TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  exp INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_email ON sessions(email);
