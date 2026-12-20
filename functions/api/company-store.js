// Company identity, responsibility history and the source index have an
// independent lifecycle. A rollback to an older Worker leaves them intact.
// No legacy engineer, operator, member or login becomes a company administrator.
import { CommandConflict } from "./project-command.js";

const schema = [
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

const versions = `SELECT json_group_object(id,revision) FROM (
  SELECT p.id,p.revision FROM engine_projects p WHERE p.owner_id=?
    AND p.restore_job_id IS NULL AND NOT EXISTS
    (SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id) ORDER BY p.id
)`;
export async function workspaceState(db, administrator) {
  const info = db
    .prepare(
      `SELECT id,version,(${versions}) AS projects FROM company_workspaces WHERE administrator_id=?`,
    )
    .bind(administrator, administrator);
  const tables = await db
    .prepare(
      "SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name IN('company_workspaces','company_records','company_activity')",
    )
    .first();
  if (tables.n !== schema.length)
    await db.batch(schema.map((sql) => db.prepare(sql)));
  let company = await info.first();
  if (!company) {
    await db
      .prepare(
        "INSERT OR IGNORE INTO company_workspaces(id,administrator_id) VALUES(?,?)",
      )
      .bind(crypto.randomUUID(), administrator)
      .run();
    company = await info.first();
  }
  return { ...company, administrator };
}

const sourceKey = (row) =>
  JSON.stringify([
    row.kind,
    row.projectId,
    row.itemId || "",
    row.operationId || "",
  ]);

// Store a permanent ID against the verified source tuple. Never merge records
// by number, name or a project-local UUID alone. A future move changes this
// index without having to edit activity, flags or approvals.
export async function indexRecords(db, company, sources) {
  const keys = sources.map(sourceKey);
  if (new Set(keys).size !== keys.length)
    throw new CommandConflict(
      "Duplicate sources need review before ownership can be changed.",
    );
  const read = db
    .prepare(
      "SELECT record_id,source_key FROM company_records WHERE workspace_id=?",
    )
    .bind(company.id);
  const index = async () =>
    new Map((await read.all()).results.map((r) => [r.source_key, r.record_id]));
  let ids = await index();
  // The first numbered import of a catalog-only product keeps its existing
  // responsibility. Only follow the saved product ID, and only when there
  // is exactly one candidate. Independent copies have separate identities.
  const promotions = [];
  const products = Map.groupBy(
    sources.filter(
      (row) => row.kind === "part" && row.productId && !row.workshopOnly,
    ),
    (row) => row.productId,
  );
  for (const [productId, rows] of products) {
    const oldKey = sourceKey({
      kind: "part",
      projectId: "",
      itemId: productId,
    });
    if (!ids.has(oldKey)) continue;
    if (rows.length !== 1 || ids.has(sourceKey(rows[0]))) {
      for (const row of rows) {
        row.needsReview = true;
        row.reviewReason ||= "Review the Workshop source";
      }
      // Keep flags visible on the original catalog record while a match
      // is uncertain. Nothing is transferred to any of its copies.
      const row = {
        kind: "part",
        projectId: "",
        itemId: productId,
        operationId: "",
        name: rows[0].name,
        number: "—",
        revision: "",
        uses: [],
        ownerName: "",
        workshopOnly: true,
        productId,
        needsReview: true,
        reviewReason: "Review the numbered copies of this Workshop product",
      };
      sources.push(row);
      keys.push(oldKey);
    } else promotions.push([oldKey, sourceKey(rows[0])]);
  }
  if (promotions.length) {
    await db
      .prepare(
        `UPDATE OR IGNORE company_records SET source_key=json_extract(move.value,'$[1]')
      FROM json_each(?) move WHERE workspace_id=? AND source_key=json_extract(move.value,'$[0]')
      AND (SELECT (${versions}) FROM company_workspaces WHERE id=?)=?`,
      )
      .bind(
        JSON.stringify(promotions),
        company.id,
        company.administrator,
        company.id,
        company.projects,
      )
      .run();
    ids = await index();
    if (
      promotions.some(([oldKey, newKey]) => ids.has(oldKey) || !ids.has(newKey))
    )
      throw new CommandConflict(
        "The Workshop source changed. Refresh and review the selection.",
      );
  }
  const missing = keys.filter((key) => !ids.has(key));
  if (missing.length) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO company_records(workspace_id,record_id,source_key)
      SELECT ?,lower(hex(randomblob(16))),value FROM json_each(?)`,
      )
      .bind(company.id, JSON.stringify(missing))
      .run();
    ids = await index();
  }
  return sources.map((source, i) => ({ ...source, id: ids.get(keys[i]) }));
}

export async function activityFor(db, company) {
  const rows = await db
    .prepare(
      "SELECT operation_id,fingerprint,created_at,payload FROM company_activity WHERE workspace_id=? AND sequence<=? ORDER BY sequence",
    )
    .bind(company.id, company.version)
    .all();
  return rows.results.map((row) => ({
    ...JSON.parse(row.payload),
    operationId: row.operation_id,
    fingerprint: row.fingerprint,
    at: row.created_at,
  }));
}
export async function saveActivity(
  db,
  administrator,
  company,
  event,
  operationId,
  fingerprint,
  projectIds,
) {
  const attempt = crypto.randomUUID(),
    at = new Date().toISOString();
  const admitted =
    "EXISTS(SELECT 1 FROM company_activity WHERE workspace_id=? AND attempt=? AND sequence=?)";
  const gate = [company.id, attempt, company.version + 1];
  const statements = [
    db
      .prepare(
        `INSERT OR IGNORE INTO company_activity(workspace_id,sequence,operation_id,fingerprint,attempt,actor_id,created_at,payload)
    SELECT id,version+1,?,?,?,?,?,? FROM company_workspaces
    WHERE id=? AND administrator_id=? AND version=? AND (${versions})=?`,
      )
      .bind(
        operationId,
        fingerprint,
        attempt,
        administrator,
        at,
        JSON.stringify(event),
        company.id,
        administrator,
        company.version,
        administrator,
        company.projects,
      ),
    db
      .prepare(
        `UPDATE company_workspaces SET version=version+1 WHERE id=? AND ${admitted}`,
      )
      .bind(company.id, ...gate),
  ];
  if (projectIds.length) {
    // Existing project settings, exports and filters read this label. Bump each
    // revision as part of the handoff so older editors cannot overwrite it.
    const edits = projectIds.map((id) => [id, crypto.randomUUID()]);
    statements.push(
      db
        .prepare(
          `UPDATE engine_projects SET owner_name=?,revision=json_extract(edit.value,'$[1]')
     FROM json_each(?) edit WHERE engine_projects.id=json_extract(edit.value,'$[0]')
     AND owner_id=? AND ${admitted}`,
        )
        .bind(event.to.name, JSON.stringify(edits), administrator, ...gate),
    );
  }
  const [result] = await db.batch(statements);
  if (result.meta.changes !== 1) {
    const prior = await db
      .prepare(
        "SELECT fingerprint FROM company_activity WHERE workspace_id=? AND operation_id=?",
      )
      .bind(company.id, operationId)
      .first();
    if (prior?.fingerprint !== fingerprint)
      throw new CommandConflict(
        "Responsibilities changed. Reload and review the selection.",
      );
  }
}
