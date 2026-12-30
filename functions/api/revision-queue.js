import { loadInventory } from "./inventory-store.js";
import { ownerDirectory, routingQueries } from "./owner-directory.js";
import { readDirectory } from "./team-directory.js";
import {
  reviewIndex,
  reviewTypes,
  reviewedOperations,
} from "./operation-reviews.js";
import { statement } from "./project-state.js";

const owned = ` FROM engine_events e JOIN engine_company_parts c
 ON c.storage_id=e.project_id AND c.item_id=e.item_id
 JOIN engine_projects p ON p.id=c.storage_id
 WHERE p.owner_id=? AND p.restore_job_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)`;

// Fetch only the routing and design summaries needed for the list. The user
// opens a single release for full drawings, instructions and review evidence.
function summaries(db, ownerId) {
  return statement(
    db,
    `SELECT c.storage_id AS projectId,c.item_id AS itemId,c.part_id AS partId,p.revision,
    e.id AS releaseId,e.created_at AS createdAt,json_extract(e.payload,'$.level') AS level,
    json_extract(e.payload,'$.source.part_number') AS partNumber,json_extract(e.payload,'$.source.name') AS partName,
    json_extract(e.payload,'$.whatChanged') AS whatChanged,json_extract(e.payload,'$.whyChanged') AS whyChanged,
    json_extract(e.payload,'$.flags') AS flags,
    (SELECT json_group_array(json_object('id',json_extract(o.value,'$.id'),'title',json_extract(o.value,'$.title'),
     'department',json_extract(o.value,'$.department'))) FROM json_each(e.payload,'$.manufacturing.operations') o) AS operations,
    (SELECT json_group_array(json_object('id',json_extract(v.value,'$.id'),
     'instructions',json_object('level',json_extract(v.value,'$.instructions.level')),
     'tooling',json_object('level',json_extract(v.value,'$.tooling.level')))) FROM json_each(e.payload,'$.operationVersions') v) AS versions,
    EXISTS(SELECT 1 FROM engine_item_links l WHERE l.source_project_id=c.storage_id AND l.source_item_id=c.item_id
     AND l.source_revision=json_extract(e.payload,'$.level')) AS pinned
    ${owned} AND e.type='part_released' ORDER BY c.part_id,level`,
    ownerId,
  );
}

function decisions(db, ownerId) {
  return statement(
    db,
    `SELECT project_id,item_id,type,payload,created_at FROM (
    SELECT e.project_id,e.item_id,e.type,e.payload,e.created_at,row_number() OVER (
      PARTITION BY e.project_id,e.item_id,json_extract(e.payload,'$.releaseId'),json_extract(e.payload,'$.opId')
      ORDER BY coalesce(json_extract(e.payload,'$.sequence'),1) DESC) AS position
    ${owned} AND e.type IN ${reviewTypes}
    ) WHERE position=1`,
    ownerId,
  );
}

function openJobs(inventory, parts, directory) {
  const dispositions = [],
    orders = new Map();
  for (const job of [...inventory.workOrders, ...inventory.batches]) {
    if (job.completedAt || job.cancelledAt) continue;
    const part = parts.get(job.partId);
    if (!part) continue;
    const {
      id,
      number,
      lot,
      quantity,
      unit,
      partId,
      partName,
      partNumber,
      projectId,
      itemId,
      occurrenceId,
      fromParts,
      releaseId,
      releaseLevel,
      draftLevel,
      revisionHold,
    } = job;
    if (revisionHold?.blocked)
      dispositions.push({
        id,
        number,
        lot,
        quantity,
        unit,
        partId,
        partName,
        partNumber,
        projectId,
        itemId,
        occurrenceId,
        fromParts,
        releaseId,
        releaseLevel,
        draftLevel,
        revisionHold,
        ...(job.steps && { batch: true }),
        ...directory.reviewer(part.projectId, part.itemId),
      });
    if (!releaseId) continue;
    for (const op of job.operations || []) {
      if (op.progress?.stage === "completed") continue;
      const key = [partId, releaseId, op.sourceOpId].join("/");
      if (!orders.has(key)) orders.set(key, []);
      orders.get(key).push({ id, number, quantity, unit });
    }
  }
  return { dispositions, orders };
}

export async function revisionQueue(env, ownerId, fixedPersonId) {
  const db = env.WORKSHOP_DB;
  const [team, results, inventory] = await Promise.all([
    readDirectory(env, ownerId),
    db.batch([
      summaries(db, ownerId),
      decisions(db, ownerId),
      ...routingQueries(db, ownerId),
    ]),
    loadInventory(db, ownerId, "tasks"),
  ]);
  const [releases, events, workspaces, transfers] = results.map(
    (row) => row.results,
  );
  const directory = ownerDirectory(ownerId, team, workspaces, transfers);
  const index = reviewIndex(events);
  const latest = new Map(releases.map((row) => [row.partId, row]));
  const { orders, dispositions } = openJobs(inventory, latest, directory);
  // Send the change narrative only once per design, even after many releases
  // with a deferred review. Assemble the relevant interval on expansion.
  const reviews = [],
    histories = {};
  let partId, history, previous, flagged;
  for (const { operations, versions, flags, pinned, ...release } of releases) {
    if (partId !== release.partId) {
      partId = release.partId;
      history = histories[partId] = [];
      flagged = new Map();
      previous = new Map();
    }
    const { level, releaseId } = release;
    const { whatChanged, whyChanged, ...summary } = release;
    history.push({
      level,
      whatChanged,
      whyChanged,
      flags: (JSON.parse(flags) || []).map(({ opId, note }) => ({
        opId,
        note,
      })),
    });
    for (const flag of history.at(-1).flags)
      flagged.set(flag.opId || "", level);
    const ops = reviewedOperations(
      {
        ...release,
        operationVersions: JSON.parse(versions),
        manufacturing: { operations: JSON.parse(operations) },
      },
      index,
      directory,
    );
    for (const op of ops) {
      const {
        id: opId,
        title,
        department,
        status,
        note,
        reviewerId: ownerId,
        reviewer: owner,
        approvedAt,
        approvedBy,
        reviewedBy,
        reviewedAt,
        instructionLevel,
        toolingLevel,
      } = op;
      const lastApproval = previous.get(opId) || null;
      reviews.push({
        ...summary,
        historyIndex: history.length - 1,
        flagged:
          Math.max(flagged.get("") || 0, flagged.get(opId) || 0) >
          (lastApproval?.level || 0),
        opId,
        title,
        department,
        status,
        note,
        ownerId,
        owner,
        approvedAt,
        approvedBy,
        reviewedBy,
        reviewedAt,
        instructionLevel,
        toolingLevel,
        latest: latest.get(partId).releaseId === releaseId,
        pinned: !!pinned,
        routingVersion: directory.routingVersion,
        lastApproval,
        orders: orders.get([partId, releaseId, opId].join("/")) || [],
      });
      if (approvedAt)
        previous.set(opId, {
          level,
          instructionLevel,
          toolingLevel,
          approvedAt,
          reviewedBy,
        });
    }
  }
  reviews.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return {
    people: directory.people,
    personId: fixedPersonId || directory.personId,
    ...(fixedPersonId && { fixedPersonId }),
    reviews,
    histories,
    dispositions,
  };
}
