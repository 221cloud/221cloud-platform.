-- Données entièrement fictives : uniquement pour la base D1 locale NEXUS AI.
-- Ces empreintes correspondent aux jetons de test documentés dans docs/nexus-ai-integration.md.
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT,
  full_name TEXT,
  role TEXT,
  status TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  max_expires_at TEXT NOT NULL
);

INSERT OR REPLACE INTO users (id, email, full_name, role, status)
VALUES
  ('local-admin', 'admin@nexus.local', 'Administrateur local', 'admin', 'active'),
  ('local-client', 'client@nexus.local', 'Client local', 'client', 'active');

INSERT OR REPLACE INTO sessions (token_hash, user_id, expires_at, max_expires_at)
VALUES
  (
    '620d70042b4a644f26a98a4462fc4fb5019f96c7f506fe2527d5ac24a051a9a7',
    'local-admin',
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+1 day'),
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+7 days')
  ),
  (
    '7ba8f770aa413d7dba2758afbcc14c7434beb960814e3db9844cb49d704af0d1',
    'local-client',
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+1 day'),
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+7 days')
  );
