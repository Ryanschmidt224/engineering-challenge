import { routingQueries, ownerDirectory } from "./owner-directory.js";
import { currentHeads, headJoin } from "./change-index.js";
import { readDirectory } from "./team-directory.js";
import { CommandConflict } from "./project-command.js";
import { statement, ProjectNotFound, rows } from "./project-state.js";
import { refreshChange } from "./change-model.js";
import { projectNameKey } from "../../assets/project-identity.js";

const key = (p, i = "", op = "") => [p, i, op].join("/");
const single = " AND e.project_id=? AND e.item_id=?";
function recordsQuery(db, ownerId, source, imported = false) {
  return statement(
    db,
    `WITH heads AS (${currentHeads("p.owner_id=?" + (source ? single : ""), imported)})
 SELECT h.project_id,h.item_id,h.id,h.sequence,json_extract(e.payload,'$.record') AS record
 ${headJoin} ORDER BY h.created_at DESC,h.id DESC`,
    ownerId,
    ...(source ? [source.projectId, source.itemId] : []),
  );
}

function partsQuery(db, ownerId, source) {
  return statement(
    db,
    `SELECT c.part_id AS partId,c.storage_id AS projectId,c.item_id AS itemId,
   p.revision,p.owner_name,i.name,i.part_number,i.revision_level AS level,
   json_extract(i.fields,'$.manufacturing.operations') AS operations,
   (SELECT json_object('releaseId',e.id,'level',json_extract(e.payload,'$.level'))
    FROM engine_events e WHERE e.project_id=c.storage_id AND e.item_id=c.item_id AND e.type='part_released'
    ORDER BY json_extract(e.payload,'$.level') DESC LIMIT 1) AS issued
   FROM engine_company_parts c JOIN engine_projects p ON p.id=c.storage_id
   JOIN engine_items i ON i.project_id=c.storage_id AND i.id=c.item_id
   WHERE p.owner_id=? AND p.restore_job_id IS NULL AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)
   ${source ? "AND c.storage_id=? AND c.item_id=?" : "AND EXISTS(SELECT 1 FROM engine_events a WHERE a.project_id=c.storage_id AND a.item_id=c.item_id AND a.type='part_change')"}
   ORDER BY i.part_number COLLATE NOCASE`,
    ownerId,
    ...(source ? [source.projectId, source.itemId] : []),
  );
}

// Part ownership follows the most recent explicit transfer. The fallback is
// the administrator's directory person, including for standalone parts.
export async function changeContext(env, ownerId, source = null) {
  const db = env.WORKSHOP_DB;
  const [team, data] = await Promise.all([
    readDirectory(env, ownerId),
    db.batch([
      partsQuery(db, ownerId, source),
      ...routingQueries(db, ownerId),
      recordsQuery(db, ownerId, source),
      ...(source ? [recordsQuery(db, ownerId, source, true)] : []),
    ]),
  ]);
  const [parts, workspaces, transfers, events, imported] = data.map(
    (x) => x.results,
  );
  if (source && !parts.length) {
    if (
      await statement(
        db,
        "SELECT 1 FROM engine_item_links WHERE project_id=? AND item_id=?",
        source.projectId,
        source.itemId,
      ).first()
    )
      throw new CommandConflict(
        "Open the original part to review or request changes.",
      );
    throw new ProjectNotFound();
  }
  const directory = ownerDirectory(ownerId, team, workspaces, transfers);
  const { active, byName, people, personId, routingVersion, assigned } =
    directory;
  const map = new Map(),
    heads = new Map();
  for (const { owner_name, operations, issued, ...part } of parts) {
    const { projectId: p, itemId: i } = part;
    const projectOwnerId =
      byName.get(projectNameKey(owner_name || "")) || personId;
    const ownerId = directory.partOwner(p, i) || projectOwnerId;
    map.set(key(p, i), {
      ...part,
      people,
      personId,
      ownerId,
      projectOwnerId,
      routingVersion,
      release: JSON.parse(issued),
      records: [],
      operations: (JSON.parse(operations) || []).map((op) => ({
        id: op.id,
        title: op.title,
        ownerId: assigned(p, i, op.id),
        assigneeId: active.has(op.assigneeId)
          ? op.assigneeId
          : byName.get(projectNameKey(op.assignee || "")) || null,
        department: op.department || "",
      })),
    });
  }
  for (const event of events) {
    const scope = map.get(key(event.project_id, event.item_id));
    if (!scope) continue;
    const record = refreshChange(scope, JSON.parse(event.record));
    scope.records.push(record);
    heads.set(key(event.project_id, event.item_id, record.id), event);
  }
  const scopes = [...map.values()];
  const scope = scopes[0];
  if (source) {
    scope.imported = imported.map((e) => JSON.parse(e.record));
    scope.linkedRequests = await rows(
      db,
      `WITH heads AS (${currentHeads("p.owner_id=? AND json_extract(e.payload,'$.record.linkedFrom.partId')=?")})
     SELECT c.part_id AS partId,json_extract(e.payload,'$.changeId') AS changeId,
       json_extract(e.payload,'$.record.linkedFrom.changeId') AS fromChangeId,json_extract(e.payload,'$.record.state') AS state
     ${headJoin} JOIN engine_company_parts c ON c.storage_id=h.project_id AND c.item_id=h.item_id`,
      ownerId,
      scope.partId,
    );
  }
  return {
    scope,
    queue: { people, personId, scopes },
    sequence: (id) =>
      heads.get(key(scope.projectId, scope.itemId, id))?.sequence || 0,
    guard: directory.guard,
  };
}
