export const schema = [
  `CREATE TABLE IF NOT EXISTS company_workspaces (
    id TEXT PRIMARY KEY, administrator_id TEXT NOT NULL UNIQUE, version INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS company_records (
    workspace_id TEXT NOT NULL REFERENCES company_workspaces(id),
    record_id TEXT NOT NULL, source_key TEXT NOT NULL,
    PRIMARY KEY(workspace_id,record_id), UNIQUE(workspace_id,source_key)
  )`,
  `CREATE TABLE IF NOT EXISTS company_activity (
    workspace_id TEXT NOT NULL REFERENCES company_workspaces(id),
    sequence INTEGER NOT NULL, operation_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
    attempt TEXT NOT NULL, actor_id TEXT NOT NULL, created_at TEXT NOT NULL,
    payload TEXT NOT NULL CHECK(json_valid(payload)),
    PRIMARY KEY(workspace_id,sequence), UNIQUE(workspace_id,operation_id)
  )`,
];
