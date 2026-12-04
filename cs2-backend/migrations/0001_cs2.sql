PRAGMA foreign_keys = ON;

CREATE TABLE snapshots (
  id TEXT PRIMARY KEY,
  created INTEGER NOT NULL,
  source_updated INTEGER NOT NULL,
  total INTEGER NOT NULL,
  special INTEGER NOT NULL,
  catalogue TEXT NOT NULL CHECK (json_valid(catalogue))
);
CREATE INDEX snapshots_latest ON snapshots(source_updated DESC, created DESC, id DESC);

CREATE TABLE players (
  id TEXT PRIMARY KEY,
  created INTEGER NOT NULL,
  name TEXT,
  moderated INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE daily (
  day TEXT PRIMARY KEY,
  snapshot TEXT NOT NULL REFERENCES snapshots(id),
  sequence TEXT NOT NULL CHECK (json_valid(sequence))
);

CREATE INDEX daily_snapshot ON daily(snapshot);

CREATE TABLE games (
  id TEXT PRIMARY KEY,
  player TEXT NOT NULL REFERENCES players(id),
  snapshot TEXT REFERENCES snapshots(id),
  start_key TEXT,
  mode TEXT NOT NULL CHECK (mode IN ('classic','clock','special','daily')),
  day TEXT,
  ranked INTEGER NOT NULL CHECK (ranked IN (0,1)),
  started INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  ended INTEGER,
  score INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL CHECK (json_valid(state)),
  submitted INTEGER
);
CREATE UNIQUE INDEX daily_attempt ON games(player, day)
  WHERE mode = 'daily' AND ranked = 1;
CREATE INDEX games_own ON games(player, mode, ended, score DESC);
CREATE UNIQUE INDEX games_start ON games(player, start_key);
CREATE INDEX games_snapshot ON games(snapshot);
CREATE INDEX games_cleanup ON games(expires);
CREATE INDEX games_ranked ON games(mode, ended, player, score DESC)
  WHERE submitted IS NOT NULL;

CREATE TABLE quotas (
  subject TEXT NOT NULL,
  action TEXT NOT NULL,
  window INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (subject, action, window)
);
