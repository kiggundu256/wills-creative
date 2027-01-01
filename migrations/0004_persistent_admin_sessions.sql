PRAGMA foreign_keys = ON;

-- Make administrator sessions non-expiring. Existing sessions remain valid.
CREATE TABLE admin_v2_sessions_new (
  id_hash TEXT PRIMARY KEY,
  admin_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  expires_at INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO admin_v2_sessions_new (id_hash, admin_id, expires_at, created_at)
SELECT id_hash, admin_id, NULL, created_at FROM admin_v2_sessions;

DROP TABLE admin_v2_sessions;
ALTER TABLE admin_v2_sessions_new RENAME TO admin_v2_sessions;
CREATE INDEX IF NOT EXISTS idx_admin_v2_sessions_expiry ON admin_v2_sessions(expires_at);
