ALTER TABLE login_attempts ADD COLUMN ip TEXT NOT NULL DEFAULT 'unknown';
CREATE INDEX IF NOT EXISTS idx_login_attempts_email_time ON login_attempts(email, attempted_at);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip_time ON login_attempts(ip, attempted_at);
CREATE TABLE IF NOT EXISTS enquiry_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ip TEXT NOT NULL,
  attempted_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_enquiry_attempts_ip_time ON enquiry_attempts(ip, attempted_at);
