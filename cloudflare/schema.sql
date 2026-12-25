-- D1 schema for the xfeed Workers port.
-- Apply with: wrangler d1 migrations apply DB --remote
-- This file matches migrations/0001_init.sql.

CREATE TABLE IF NOT EXISTS accounts (
  handle TEXT PRIMARY KEY,
  display_handle TEXT NOT NULL,
  user_id TEXT,
  name TEXT,
  avatar TEXT,
  last_success_unix INTEGER,
  newest_id TEXT,
  last_error TEXT
);

CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  name TEXT NOT NULL,
  username TEXT NOT NULL,
  avatar TEXT,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  entities_json TEXT NOT NULL,
  media_json TEXT NOT NULL,
  like_count INTEGER NOT NULL DEFAULT 0,
  retweet_count INTEGER NOT NULL DEFAULT 0,
  reply_count INTEGER NOT NULL DEFAULT 0,
  bookmark_count INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS posts_account_created
  ON posts (account, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS posts_created
  ON posts (created_at DESC);

CREATE INDEX IF NOT EXISTS posts_hot
  ON posts (created_at DESC, like_count, retweet_count, reply_count, bookmark_count);

CREATE TABLE IF NOT EXISTS pageviews (
  day TEXT PRIMARY KEY,
  count INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS popularity_snapshot (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  day TEXT NOT NULL,
  body TEXT NOT NULL
);
