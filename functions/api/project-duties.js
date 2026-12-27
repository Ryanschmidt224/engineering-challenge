import { partStoreSQL, partsOnlySQL } from "./part-storage.js";
// A People edit is admitted by the caller's single, guarded D1 batch. Planning
// is read-only, including before anyone has opened Responsibilities.
import { projectNameKey } from "../../assets/project-identity.js";
import { canonicalJSON, sha256 } from "./project-command.js";
import { projectEngineSchemaReady } from "./project-engine-migrations.js";
import { statement } from "./project-state.js";
import { TeamError } from "./team-directory.js";

const scope = `p.owner_id=? AND p.restore_job_id IS NULL AND NOT EXISTS
  (SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)`;
// A handoff preview can race the move to Parts even though that move
// deliberately preserves the revision of every engineering definition.
const versions = `SELECT json_group_object(id,revision) FROM (
  SELECT p.id,p.revision || ${partsOnlySQL()} AS revision FROM engine_projects p WHERE ${scope} ORDER BY p.id)`;

// Only the most recent handoff for each record is a current responsibility.
// Historical transfers, flags, signed releases and recorded work stay intact.
const currentAssignments = `WITH ranked AS (
  SELECT r.source_key, r.record_id, json_extract(a.payload,'$.to.id') AS person,
    row_number() OVER (PARTITION BY r.record_id ORDER BY a.sequence DESC) AS rn
  FROM company_workspaces w
  JOIN company_activity a ON a.workspace_id=w.id AND a.sequence<=w.version
  JOIN json_each(a.payload,'$.targets') t
  JOIN company_records r ON r.workspace_id=w.id AND r.record_id=json_extract(t.value,'$.id')
  WHERE w.administrator_id=? AND json_extract(a.payload,'$.action')='transfer'
)
SELECT record_id AS id, source_key FROM ranked WHERE rn=1 AND person=?`;

function operationWrites(db, ownerId, rows, to) {
  // Update by array position in the guarded project revision. Each item can
  // have several matches. Rebuild just the live array, in original order.
  return statement(
    db,
    `UPDATE engine_items AS i SET fields=json_set(fields,'$.manufacturing.operations',
    json((SELECT json_group_array(json(updated)) FROM (SELECT CASE WHEN op.key IN (SELECT value FROM json_each(edit.value,'$[2]'))
       THEN json_set(op.value,'$.assigneeId',?,'$.assignee',?) ELSE op.value END AS updated
     FROM json_each(i.fields,'$.manufacturing.operations') op ORDER BY op.key))))
    FROM json_each(?) edit
    WHERE i.project_id=json_extract(edit.value,'$[0]') AND i.id=json_extract(edit.value,'$[1]')
      AND EXISTS(SELECT 1 FROM engine_projects p WHERE p.id=i.project_id AND ${scope})`,
    to.id,
    to.name,
    JSON.stringify(rows),
    ownerId,
  );
}

async function handoff(db, ownerId, company, from, to, targets, directory) {
  const author = directory?.people.find(
    (p) => p.id === directory.ownerPersonId,
  );
  const rename = from.id === to.id;
  const event = {
    action: "transfer",
    ...(rename && { rename: true }),
    author: author?.name || "Administrator",
    personId: author?.id || null,
    to: { id: to.id, name: to.name },
    note: rename ? "Updated in People." : "Duties transferred in People.",
    targets: targets.map((id) => ({ id, ownerId: from.id, name: from.name })),
  };
  return [
    statement(
      db,
      `INSERT INTO company_activity(workspace_id,sequence,operation_id,fingerprint,attempt,actor_id,created_at,payload)
      VALUES(?,?,?,?,?,?,?,?)`,
      company.id,
      company.version + 1,
      crypto.randomUUID(),
      await sha256(canonicalJSON(event)),
      crypto.randomUUID(),
      ownerId,
      new Date().toISOString(),
      JSON.stringify(event),
    ),
    statement(
      db,
      "UPDATE company_workspaces SET version=version+1 WHERE id=? AND administrator_id=?",
      company.id,
      ownerId,
    ),
  ];
}

export async function projectDuties(db, ownerId, from, to, directory) {
  const plan = { count: 0, writes: [], guards: [] };
  if (!db || !(await projectEngineSchemaReady(db))) return plan;
  const [head, projects, operations, assignments] = await db.batch([
    statement(
      db,
      `SELECT (${versions}) AS projects,w.id,w.version FROM (SELECT 1)
      LEFT JOIN company_workspaces w ON w.administrator_id=?`,
      ownerId,
      ownerId,
    ),
    statement(
      db,
      `SELECT p.id,p.owner_name,
      ${partStoreSQL()} AS library,
      EXISTS(SELECT 1 FROM engine_project_archives a WHERE a.project_id=p.id AND a.archived_at IS NOT NULL) AS archived,
      CASE WHEN json_extract(p.overview,'$.developmentTest.status') IS NOT 'complete'
        AND json_extract(p.overview,'$.developmentTest.parentId') IS NOT NULL
        THEN json_extract(p.overview,'$.developmentTest.assigneeId') END AS test
      FROM engine_projects p WHERE ${scope}`,
      ownerId,
    ),
    statement(
      db,
      `SELECT p.id AS projectId,i.id AS itemId,op.key AS idx,
       json_extract(op.value,'$.id') AS operationId,json_extract(op.value,'$.assigneeId') AS person,
       json_extract(op.value,'$.assignee') AS name,json_extract(op.value,'$.progress.stage') AS stage
      FROM engine_projects p JOIN engine_items i ON i.project_id=p.id
      JOIN engine_company_parts c ON c.storage_id=i.project_id AND c.item_id=i.id
      LEFT JOIN engine_selections s ON s.project_id=i.project_id AND s.id=i.id
      LEFT JOIN json_each(i.fields,'$.manufacturing.operations') op
        ON i.kind='part' AND coalesce(json_extract(i.fields,'$.supply'),
           CASE WHEN s.id IS NULL THEN 'made' ELSE 'purchased' END)='made'
      WHERE ${scope} AND (
        NOT EXISTS(SELECT 1 FROM engine_occurrences o WHERE o.project_id=i.project_id AND o.item_id=i.id)
        OR EXISTS(SELECT 1 FROM engine_occurrences o WHERE o.project_id=i.project_id AND o.item_id=i.id AND o.removed_at IS NULL)
        OR EXISTS(SELECT 1 FROM engine_detached_parts d WHERE d.project_id=i.project_id AND d.item_id=i.id)
      )`,
      ownerId,
    ),
    statement(db, currentAssignments, ownerId, from.id),
  ]);
  const company = head.results[0];
  plan.guards.push(
    { sql: `(${versions})=?`, values: [ownerId, company.projects] },
    {
      sql: "coalesce((SELECT version FROM company_workspaces WHERE administrator_id=?),0)=?",
      values: [ownerId, company.version || 0],
    },
  );
  const names = new Set(
    [from.name, ...(from.aliases || [])].map(projectNameKey),
  );
  const changed = new Map(),
    edited = new Map(),
    liveParts = new Set(),
    liveOperations = new Set();
  // ID-backed fields take precedence over a stale display label. Legacy
  // owners and assignments can be linked by current or reserved prior name.
  for (const p of projects.results) {
    if (p.library || p.archived) continue;
    const owner = names.has(projectNameKey(p.owner_name));
    const test = p.test === from.id;
    plan.count += Number(owner) + Number(test);
    if (owner && to?.name.length > 80)
      throw new TeamError(
        400,
        "A project owner’s name can have up to 80 characters.",
      );
    if (owner || (test && to?.id !== from.id))
      changed.set(p.id, [p.id, owner ? 1 : 0, test ? 1 : 0]);
  }
  for (const op of operations.results) {
    const { projectId: p, itemId: i } = op;
    // Include standalone designs and detached originals used by other projects.
    // An archived part without a pin is no longer an active responsibility.
    liveParts.add(JSON.stringify(["part", p, i, ""]));
    if (op.idx === null) continue;
    liveOperations.add(JSON.stringify(["operation", p, i, op.operationId]));
    if (
      op.stage === "completed" ||
      !(op.person ? op.person === from.id : names.has(projectNameKey(op.name)))
    )
      continue;
    plan.count++;
    if (!changed.has(p)) changed.set(p, [p, 0, 0]);
    const key = p + "/" + i;
    if (!edited.has(key)) edited.set(key, [p, i, []]);
    edited.get(key)[2].push(op.idx);
  }
  const targets = [];
  for (const { id, source_key: key } of assignments.results) {
    const [kind, p] = JSON.parse(key);
    if (kind === "project") {
      // The current label supersedes older history if the owner was
      // changed manually in project settings.
      if (changed.get(p)?.[1]) targets.push(id);
      continue;
    }
    if (kind === "part" && p && !liveParts.has(key)) continue;
    if (kind === "operation" && !liveOperations.has(key)) continue;
    if (kind !== "part" && kind !== "operation") continue;
    targets.push(id);
    plan.count++;
  }
  if (!to) return plan;
  if (edited.size)
    plan.writes.push(operationWrites(db, ownerId, [...edited.values()], to));
  if (changed.size) {
    const edits = [...changed.values()].map((row) => [
      ...row,
      crypto.randomUUID(),
    ]);
    plan.writes.push(
      statement(
        db,
        `UPDATE engine_projects SET
      owner_name=CASE WHEN json_extract(e.value,'$[1]') THEN ? ELSE owner_name END,
      overview=CASE WHEN json_extract(e.value,'$[2]') THEN json_set(overview,'$.developmentTest.assigneeId',?) ELSE overview END,
      revision=json_extract(e.value,'$[3]') FROM json_each(?) e
      WHERE engine_projects.id=json_extract(e.value,'$[0]') AND owner_id=?`,
        to.name,
        to.id,
        JSON.stringify(edits),
        ownerId,
      ),
    );
  }
  if (targets.length)
    plan.writes.push(
      ...(await handoff(db, ownerId, company, from, to, targets, directory)),
    );
  return plan;
}
