import { canEdit, canOperate } from "../../assets/department-access.js";
import { requireConcreteAssembly } from "./assembly-routing.js";
import {
  recordReview,
  reviewedOperations,
  reviewIndex,
  reviewTypes,
} from "./operation-reviews.js";
import { reviewDirectory } from "./owner-directory.js";
import {
  operationNotesSQL,
  productionInstructions,
} from "./operation-instructions.js";
import { releaseChanges } from "./part-changes.js";
import { pendingManufacture } from "./change-index.js";
import { operationVersions } from "./release-operations.js";
import { matchesPin } from "./release-pins.js";
import { validateReleaseSize } from "./release-backup.js";
import { revisionLetter } from "../../assets/project-presentation.js";
import { commitProjectCommand, CommandConflict } from "./project-command.js";
import { captureProjectPart } from "./project-part-snapshot.js";
import { expandProjectSnapshot } from "./project-snapshot-values.js";
import { releasePackage } from "./release-package.js";
import {
  addEvent,
  addFileLinks,
  configurationPlan,
  currentEngineeringFile,
  decode,
  itemContext,
  ProjectNotFound,
  statement,
  text,
  uuid,
} from "./project-state.js";

// A release and its evidence are append-only. Advancing the editable definition
// is part of the same revision-checked command. Old checkpoints aren't approvals.
const signedBy = (owner) => owner.displayName?.trim() || owner.id;
const live = "type='part_released'";
const identity = "project_id=? AND item_id=?";
const releases = "type IN ('part_released','part_release_imported')";
const level = "json_extract(payload,'$.level')";
const order = " ORDER BY " + level + " DESC,created_at DESC,id DESC";
const header =
  "id AS releaseId," +
  level +
  " AS level,created_at AS createdAt,json_extract(payload,'$.releasedBy') AS releasedBy";

export async function latestRelease(db, projectId, itemId, through = "") {
  return statement(
    db,
    "SELECT " +
      header +
      " FROM engine_events WHERE " +
      identity +
      " AND " +
      live +
      (through ? " AND created_at<=?" : "") +
      order +
      " LIMIT 1",
    projectId,
    itemId,
    ...(through ? [through] : []),
  ).first();
}

async function original(db, projectId, itemId) {
  const row = await statement(
    db,
    "SELECT part_id FROM engine_company_parts WHERE storage_id=? AND item_id=?",
    projectId,
    itemId,
  ).first();
  if (row) return row.part_id;
  if (
    await statement(
      db,
      "SELECT 1 FROM engine_item_links WHERE project_id=? AND item_id=?",
      projectId,
      itemId,
    ).first()
  )
    throw new CommandConflict(
      "Open the original part to release or approve a revision.",
    );
  throw new ProjectNotFound();
}

// Use each issued child's original design configuration. A released
// subassembly already contains its complete frozen logical composition.
async function releasedChildren(db, projectId, dependencies) {
  const refs = (dependencies || []).filter(
    (row) => row.releaseId && row.projectId === projectId,
  );
  if (!refs.length) return null;
  const data = await statement(
    db,
    `SELECT e.id,c.snapshot FROM engine_events e
    JOIN engine_configurations c ON c.project_id=e.project_id AND c.item_id=e.item_id AND c.id=json_extract(e.payload,'$.configurationId')
    WHERE e.project_id=? AND e.type='part_released' AND e.id IN (SELECT value FROM json_each(?))`,
    projectId,
    JSON.stringify([...new Set(refs.map((row) => row.releaseId))]),
  ).all();
  const stored = new Map(
    data.results.map((row) => [
      row.id,
      { snapshot: JSON.parse(row.snapshot), write() {} },
    ]),
  );
  return new Map(
    refs.map((row) => {
      const config = stored.get(row.releaseId);
      if (!config || config.snapshot.item.id !== row.itemId)
        throw new CommandConflict(
          "A released component configuration is missing.",
        );
      return [row.occurrenceId, config];
    }),
  );
}

export async function releasePart(
  db,
  input,
  project,
  itemId,
  body,
  owner,
  env,
) {
  const partId = await original(db, project.id, itemId);
  const whatChanged = text(body.whatChanged, 5000, "What changed", true),
    whyChanged = text(body.whyChanged, 5000, "Why it changed", true);
  const { item, occurrence } = await itemContext(db, project.id, itemId, {
    occurrenceId: body.occurrenceId,
    requireOccurrence: true,
  });
  requireConcreteAssembly(item);
  const level = item.revision_level;
  const changes = await releaseChanges(db, env, project, item, body, owner);
  const capture = await captureProjectPart(db, project, item, occurrence);
  const frozen = await releasePackage(
    db,
    project,
    item,
    occurrence,
    body.fileIds,
    capture.snapshot,
  );
  const file = await currentEngineeringFile(db, project.id, itemId);
  const configuration = await configurationPlan(
    db,
    project,
    item,
    occurrence,
    file,
    {
      releasedChildren: await releasedChildren(
        db,
        project.id,
        frozen.dependencies,
      ),
    },
  );
  const reviews = await operationVersions(db, project, item, frozen);
  const payload = {
    ...changes?.evidence,
    operationVersions: reviews.versions,
    partId,
    level,
    configurationId: configuration.id,
    actorId: input.actorId,
    releasedBy: signedBy(owner),
    whatChanged,
    whyChanged,
    entryDetails: {
      whatChanged,
      whyChanged,
      notes: "",
      photos: [],
      photoNames: {},
    },
    source: { id: itemId, name: item.name, part_number: item.part_number },
    snapshot: capture.snapshot,
    ...frozen,
  };
  validateReleaseSize(payload);
  return commitProjectCommand(db, input, (w) => {
    w.require(
      "EXISTS(SELECT 1 FROM engine_company_parts WHERE storage_id=? AND item_id=? AND part_id=?)",
      project.id,
      itemId,
      partId,
    );
    reviews.guard(w);
    configuration.write(w);
    capture.write(w);
    const releaseId = addEvent(
      w,
      project.id,
      itemId,
      "part_released",
      "Revision " + revisionLetter(level) + " released",
      payload,
      whatChanged.slice(0, 300),
    );
    changes?.write(w, releaseId);
    addFileLinks(w, project.id, { event_id: releaseId }, frozen.files);
    w.update(
      "engine_items",
      { revision_level: level + 1 },
      { project_id: project.id, id: itemId },
    );
    return { releaseId, eventId: releaseId, level, itemId };
  });
}

const approvalsSQL =
  "SELECT project_id,item_id,type,payload,created_at FROM engine_events WHERE " +
  identity +
  " AND type IN " +
  reviewTypes;

export async function listReleases(db, projectId, itemId, env, ownerId) {
  const [history, reviews] = await db.batch([
    statement(
      db,
      "SELECT " +
        header +
        ",type,json_extract(payload,'$.whatChanged') AS whatChanged,json_extract(payload,'$.whyChanged') AS whyChanged,json_extract(payload,'$.manufacturing.operations') AS ops,json_extract(payload,'$.operationVersions') AS versions FROM engine_events WHERE " +
        identity +
        " AND " +
        releases +
        order,
      projectId,
      itemId,
    ),
    statement(db, approvalsSQL, projectId, itemId),
  ]);
  const index = reviewIndex(reviews.results);
  const directory = history.results.some(
    (row) => row.type === "part_released" && row.ops && row.ops !== "[]",
  )
    ? await reviewDirectory(env, ownerId)
    : null;
  return {
    releases: history.results.map(({ ops, type, versions, ...row }) => {
      const imported = type === "part_release_imported";
      return {
        ...row,
        imported,
        operations: reviewedOperations(
          {
            ...row,
            projectId,
            itemId,
            imported,
            manufacturing: { operations: JSON.parse(ops) },
            operationVersions: JSON.parse(versions),
          },
          index,
          directory,
        ),
      };
    }),
  };
}

async function savedRelease(
  db,
  projectId,
  itemId,
  releaseId = null,
  pinned = null,
  directory = null,
) {
  const conditions = releaseId
    ? " AND id=?"
    : pinned != null
      ? " AND " + level + "=?"
      : "";
  const [events, reviews] = await db.batch([
    statement(
      db,
      "SELECT * FROM engine_events WHERE " +
        identity +
        " AND " +
        (releaseId ? releases : live) +
        conditions +
        order +
        " LIMIT 1",
      projectId,
      itemId,
      ...(conditions ? [releaseId || pinned] : []),
    ),
    statement(
      db,
      approvalsSQL +
        (releaseId ? " AND json_extract(payload,'$.releaseId')=?" : ""),
      projectId,
      itemId,
      ...(releaseId ? [releaseId] : []),
    ),
  ]);
  if (!events.results.length) return null;
  const event = decode(events.results[0]),
    payload = event.payload,
    imported = event.type === "part_release_imported";
  const saved = {
    ...payload,
    releaseId: event.id,
    projectId,
    itemId,
    createdAt: event.created_at,
    imported,
  };
  saved.operations = reviewedOperations(
    saved,
    reviewIndex(reviews.results),
    directory,
  );
  if (directory && !imported && saved.operations.length)
    saved.routingVersion = directory.routingVersion;
  return saved;
}
export async function releaseDetail(
  db,
  projectId,
  itemId,
  releaseId,
  env,
  ownerId,
  viewer,
) {
  if (!uuid(releaseId)) throw new ProjectNotFound();
  const saved = await savedRelease(
    db,
    projectId,
    itemId,
    releaseId,
    null,
    await reviewDirectory(env, ownerId),
  );
  if (!saved) throw new ProjectNotFound("Release not found.");
  saved.snapshot = await expandProjectSnapshot(db, projectId, saved.snapshot);
  // Both the inbox and the part show this release. Resolve each decision
  // against its own routing, even when one reviewer covers several steps.
  if (viewer?.teamMember) {
    for (const op of saved.operations)
      op.readOnly =
        op.reviewerId !== viewer.personId ||
        !canEdit(viewer, "Manufacturing") ||
        !canOperate(viewer, op, !!saved.snapshot?.item?.is_assembly);
  }
  if (saved.changeIds && !saved.imported)
    saved.pendingActions = await pendingManufacture(
      db,
      projectId,
      itemId,
      releaseId,
    );
  return saved;
}

export async function approveOperation(
  db,
  input,
  project,
  itemId,
  body,
  owner,
  env,
) {
  const partId = await original(db, project.id, itemId);
  const { releaseId, opId } = body;
  if (!uuid(releaseId) || typeof opId !== "string")
    throw Error("Choose a released revision and an operation.");
  const saved = await savedRelease(db, project.id, itemId, releaseId);
  if (!saved) throw new ProjectNotFound("Release not found.");
  if (saved.imported || saved.partId !== partId)
    throw new CommandConflict("Imported history cannot authorize production.");
  if (owner.teamMember) {
    const op = saved.operations.find((row) => row.id === opId);
    if (!op || !canOperate(owner, op, !!saved.snapshot?.item?.is_assembly)) {
      throw Object.assign(
        Error("Review this operation in its assigned department."),
        { status: 403 },
      );
    }
  }
  return recordReview(
    db,
    input,
    saved,
    body,
    signedBy(owner),
    await reviewDirectory(env, owner.id),
  );
}

// Never promote a pinned project to a newer release behind the user's back.
// A job admission must fence the source workspace as well as its destination.
export async function productionRelease(
  db,
  project,
  item,
  revisions,
  command = {},
) {
  const source = await statement(
    db,
    `SELECT k.part_id,k.source_project_id AS projectId,k.source_item_id AS itemId,
    p.revision,l.source_revision AS pinned,
    json_type(src.fields,'$.assemblyConfig') AS master,
    ${operationNotesSQL} AS operationNotes FROM engine_part_keys k
    JOIN engine_projects p ON p.id=k.source_project_id
    JOIN engine_items src ON src.project_id=k.source_project_id AND src.id=k.source_item_id
    LEFT JOIN engine_item_links l ON l.project_id=k.project_id AND l.item_id=k.item_id
    WHERE k.project_id=? AND k.item_id=?`,
    project.id,
    item.id,
  ).first();
  if (!source) throw new ProjectNotFound();
  requireConcreteAssembly(item, source.master);
  if (
    revisions.has(source.projectId) &&
    revisions.get(source.projectId) !== source.revision
  )
    throw new CommandConflict();
  revisions.set(source.projectId, source.revision);
  const saved = await savedRelease(
    db,
    source.projectId,
    source.itemId,
    null,
    source.pinned,
  );
  if (!saved) {
    if (
      source.pinned != null &&
      (await latestRelease(db, source.projectId, source.itemId))
    )
      throw new CommandConflict(
        "This project's pinned revision has no production release. Review the original part.",
      );
    if (
      await statement(
        db,
        "SELECT 1 FROM engine_events WHERE project_id=? AND item_id=? AND type='part_release_imported'",
        source.projectId,
        source.itemId,
      ).first()
    )
      throw new CommandConflict(
        "Release this part locally before starting work. Imported history cannot authorize production.",
      );
    return null;
  }
  if (source.pinned != null && !matchesPin(item, saved.snapshot.item))
    throw new CommandConflict(
      "The saved project design differs from the released revision. Review the original part before starting work.",
    );
  if (saved.partId !== source.part_id)
    throw new CommandConflict("The release does not match this part.");
  // An explicit work-order acknowledgment admits the order with individual
  // steps on hold. A standalone batch cannot enforce per-operation holds.
  const holdSteps =
    command.action === "releaseWorkOrder" &&
    command.allowReviewHolds === true &&
    command.expectedReleaseId === saved.releaseId;
  const pending = saved.changeIds
    ? await pendingManufacture(
        db,
        source.projectId,
        source.itemId,
        saved.releaseId,
      )
    : [];
  if (
    pending.some(
      (action) =>
        !holdSteps ||
        !saved.operations.some((op) => op.id === action.opId && !op.approvedAt),
    )
  )
    throw new CommandConflict(
      "Complete the change actions due before manufacture for this revision.",
    );
  if (!holdSteps && saved.operations.some((op) => !op.approvedAt))
    throw new CommandConflict(
      "Review and approve each operation on released revision " +
        revisionLetter(saved.level) +
        " before starting production.",
    );
  saved.admissionLevel =
    source.pinned != null
      ? (await latestRelease(db, source.projectId, source.itemId))?.level
      : saved.level;
  return productionInstructions(
    saved,
    command.action === "releaseWorkOrder"
      ? JSON.parse(source.operationNotes)
      : undefined,
  );
}
