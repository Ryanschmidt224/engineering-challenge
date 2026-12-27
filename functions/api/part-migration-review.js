import { validOrganization } from "./part-organization.js";
import { projectCollection } from "./initial-collections.js";
import { PROJECT_ENGINE_SCHEMA_VERSION } from "./project-engine-migrations.js";
import { openRestoreOperation } from "./project-restore-guards.js";

// This is a list of source storage addresses, including development tests
// hidden by the old top-level browser. A private library is already Parts.
const owned = `owned AS (
 SELECT p.id,p.name,p.revision,p.overview,p.created_at,
        n.project_number,a.archived_at
 FROM engine_projects p
 LEFT JOIN engine_project_numbers n ON n.project_id=p.id
 LEFT JOIN engine_project_archives a ON a.project_id=p.id
 WHERE p.owner_id=? AND p.restore_job_id IS NULL
   AND NOT EXISTS(SELECT 1 FROM engine_library_spaces s WHERE s.project_id=p.id)
)`;

// Project revisions change with content. Also check background transitions
// that can create or delete an entire store outside an ordinary editor save.
const busy = `EXISTS(SELECT 1 FROM engine_project_deletions WHERE actor_id=? AND state='deleting')
 OR EXISTS(SELECT 1 FROM engine_projects WHERE owner_id=? AND restore_job_id IS NOT NULL)
 OR EXISTS(SELECT 1 FROM engine_restore_jobs j WHERE j.actor_id=? AND j.state<>'complete'
    AND ${openRestoreOperation("j")} AND NOT EXISTS(
      SELECT 1 FROM engine_restore_jobs done WHERE done.actor_id=j.actor_id
      AND done.project_id=j.project_id AND done.operation_id=j.operation_id AND done.state='complete'))
 OR EXISTS(SELECT 1 FROM engine_instruction_deletions WHERE actor_id=? AND completed_at IS NULL)`;

const snapshot = `WITH RECURSIVE ${owned}, active(project_id,id,item_id) AS (
  SELECT o.project_id,o.id,o.item_id FROM engine_occurrences o JOIN owned p ON p.id=o.project_id
    WHERE o.parent_id IS NULL AND o.removed_at IS NULL
  UNION
  SELECT o.project_id,o.id,o.item_id FROM engine_occurrences o JOIN active a
    ON a.id=o.parent_id AND a.project_id=o.project_id WHERE o.removed_at IS NULL
)
SELECT p.id,p.name,p.revision,p.project_number,p.archived_at,p.created_at,
 json_extract(p.overview,'$.developmentTest.parentId') AS parentId,
 coalesce(json_array_length(p.overview,'$.notes'),0) AS notes,
 coalesce(json_array_length(p.overview,'$.milestones'),0) AS milestones,
 (SELECT count(*) FROM json_each(p.overview,'$.developmentTest')
    WHERE key IN ('objective','procedure','results','conclusion') AND trim(value)<>'') AS testNotes,
 EXISTS(SELECT 1 FROM json_each(p.overview)
    WHERE key NOT IN ('version','extendedNumbering','category','developmentTest')
      AND value IS NOT NULL AND value NOT IN ('','[]','{}')) AS details,
 (SELECT count(*) FROM engine_items i WHERE i.project_id=p.id) AS storedItems,
 (SELECT count(*) FROM engine_files f WHERE f.project_id=p.id AND f.state='ready') AS files,
 (SELECT coalesce(sum(f.size),0) FROM engine_files f WHERE f.project_id=p.id AND f.state='ready') AS bytes,
 (SELECT count(*) FROM engine_records r WHERE r.project_id=p.id) AS records,
 (SELECT count(*) FROM engine_steps s WHERE s.project_id=p.id) AS steps,
 (SELECT count(*) FROM engine_events e WHERE e.project_id=p.id) AS events,
 count(a.id)-count(k.part_id) AS missing,
 json_group_array(DISTINCT k.part_id) AS members
 FROM owned p LEFT JOIN active a ON p.id=a.project_id
 LEFT JOIN engine_part_keys k ON k.project_id=p.id AND k.item_id=a.item_id AND k.owner_id=?
 GROUP BY p.id ORDER BY p.project_number,p.id`;

function scopeDetails(source) {
  const {
    id,
    name,
    project_number: number,
    parentId,
    archived_at,
    details,
    storedItems,
    records,
    steps,
    events,
    notes,
    milestones,
    testNotes,
    files,
    bytes,
  } = source;
  const partIds = JSON.parse(source.members).filter(Boolean).sort();
  return {
    id,
    number,
    name,
    parentId,
    partIds,
    files,
    bytes,
    storedItems,
    records,
    steps,
    events,
    notes,
    milestones,
    testNotes,
    hasEvidence: !!(
      details ||
      storedItems ||
      records ||
      steps ||
      events ||
      notes ||
      milestones ||
      testNotes ||
      files
    ),
    empty: !partIds.length,
    archived: !!archived_at,
    collectionId: null,
  };
}

function projectLists(data, source, report, existing, sourceAt) {
  const scopes = new Map(report.scopes.map((s) => ["workspace:" + s.id, s]));
  const next = structuredClone(data);
  const seen = new Set(
    next.collections.map((group) => group.name.trim().toLowerCase()),
  );
  // Preserve every old shortcut in the receipt. Never count a workspace as
  // inventory or silently pin an entire build when only its header was pinned.
  function references(keys, field) {
    const kept = [];
    for (const key of keys) {
      if (!key.startsWith("workspace:")) {
        kept.push(key);
        continue;
      }
      const scope = scopes.get(key);
      if (!scope) {
        report.blocked ||=
          "An old workspace shortcut has no matching source. Review the collection first.";
        continue;
      }
      report.shortcuts.push({ id: scope.id, ...field });
    }
    return kept;
  }
  next.pinned = references(next.pinned, { list: "pinned" });
  next.commonStock = references(next.commonStock, { list: "commonStock" });
  for (const c of next.collections)
    c.partIds = references(c.partIds, { collectionId: c.id });
  for (const [i, scope] of report.scopes.entries()) {
    const id = "legacy-" + scope.id;
    let c = next.collections.find((group) => group.id === id);
    // A newer storage area could not have been removed from this saved
    // list yet. Older missing lists are treated as deliberately removed.
    const createdLater =
      Date.parse(source[i].created_at) > Date.parse(sourceAt);
    if (!c && !scope.archived && (!existing || createdLater)) {
      c = projectCollection(source[i], seen, false);
      next.collections.push(c);
    }
    // An owner may have removed the original seeded list or individual
    // memberships. Current physical uses stay in the immutable report,
    // independently of the owner’s edited collection.
    if (!c) continue;
    scope.collectionId = c.id;
    if (
      c.description ===
      "From P" +
        scope.number +
        ". Open the workspace for its original build and history."
    )
      c.description =
        "From P" +
        scope.number +
        ". Saved build details are available in history.";
  }
  return next;
}

export async function buildPartsReview(db, id, source) {
  const [status, rows] = await db.batch([
    db.prepare("SELECT (" + busy + ") AS busy").bind(id, id, id, id),
    db.prepare(snapshot).bind(id, id),
  ]);
  const originals = rows.results;
  const versions = originals.map((p) => [p.id, p.revision, p.archived_at]);
  const scopes = originals.map(scopeDetails);
  const uses = new Map();
  const report = {
    scopes,
    items: 0,
    files: 0,
    bytes: 0,
    shared: 0,
    archived: 0,
    shortcuts: [],
    blocked: "",
  };
  if (status.results[0]?.busy)
    report.blocked =
      "Finish the outstanding deletion or recovery before moving to Parts.";
  if (originals.some((p) => !p.project_number || p.missing))
    report.blocked =
      "A workspace has an unknown part identity or number. Review the original first.";
  for (const scope of scopes) {
    report.bytes += scope.bytes;
    report.files += scope.files;
    if (scope.archived) {
      report.archived++;
      continue;
    }
    for (const id of scope.partIds) uses.set(id, (uses.get(id) || 0) + 1);
  }
  report.items = uses.size;
  report.shared = [...uses.values()].filter((n) => n > 1).length;
  if (!validOrganization(source.data)) {
    report.blocked = "A saved collection needs review. No parts were moved.";
    return { report, versions };
  }
  const existing = source.pending
    ? source.sourceRevision !== null
    : source.revision !== null;
  const next = projectLists(
    source.data,
    originals,
    report,
    existing,
    source.sourceAt,
  );
  const size = (value) =>
    new TextEncoder().encode(JSON.stringify(value)).length;
  if (
    !validOrganization(next) ||
    size(next) > 1900000 ||
    size(report) > 1750000
  )
    report.blocked =
      "This directory needs review before conversion. No records were removed.";
  return { report, versions, next };
}

// Only the admitted attempt can change how storage is interpreted. Compare
// the complete revision set including absent/new scopes in one transaction.
// Simultaneous backups, source edits or restored copies never get overwritten.
export async function admitParts(db, id, attempt, versions, report) {
  const current = JSON.stringify(versions);
  await db.batch([
    db
      .prepare(
        `WITH ${owned}, expected AS (
     SELECT json_extract(value,'$[0]') AS id,json_extract(value,'$[1]') AS revision,
       json_extract(value,'$[2]') AS archived_at FROM json_each(?)
  )
  INSERT INTO engine_parts_owners(owner_id,migrated_at,report)
  SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM engine_parts_preparations WHERE owner_id=? AND attempt=?)
    AND NOT EXISTS(SELECT 1 FROM engine_parts_owners WHERE owner_id=?)
    AND (SELECT count(*) FROM owned)=(SELECT count(*) FROM expected)
    AND NOT EXISTS(SELECT 1 FROM expected e LEFT JOIN owned o ON e.id=o.id
      WHERE o.id IS NULL OR e.revision IS NOT o.revision OR e.archived_at IS NOT o.archived_at)
    AND (SELECT MAX(version) FROM project_engine_migrations)=?
    AND NOT (${busy})`,
      )
      .bind(
        id,
        current,
        id,
        new Date().toISOString(),
        JSON.stringify(report),
        id,
        attempt,
        id,
        PROJECT_ENGINE_SCHEMA_VERSION,
        id,
        id,
        id,
        id,
      ),
    db
      .prepare(
        "DELETE FROM engine_parts_preparations WHERE owner_id=? AND attempt=?",
      )
      .bind(id, attempt),
  ]);
}
