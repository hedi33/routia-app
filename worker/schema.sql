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

-- Mot de passe oublié (v10.1) : codes à usage unique, stockés hachés
CREATE TABLE IF NOT EXISTS resets (th TEXT PRIMARY KEY, email TEXT NOT NULL, exp INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS resets_email ON resets(email);

-- Quotas journaliers (v10.2)
CREATE TABLE IF NOT EXISTS usage (email TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (email, day, kind));

-- Sauvegarde complète de chaque compte (créée aussi automatiquement par le Worker)
CREATE TABLE IF NOT EXISTS userdata (email TEXT PRIMARY KEY, data TEXT, rev INTEGER, updated INTEGER);
