import { changeContext } from "./change-context.js";
import { transition } from "./change-model.js";
import {
  buildChecklist,
  normalizeChecklist,
  confirmChecklist,
} from "./change-checklist.js";
import { currentHeads, headJoin, formalPending } from "./change-index.js";
import { CommandConflict, commitProjectCommand } from "./project-command.js";
import {
  addEvent,
  addFileLinks,
  itemContext,
  ProjectNotFound,
  rows,
  statement,
  uuid,
} from "./project-state.js";

const labels = {
  inquiry: "Change inquiry",
  reply: "Inquiry reply",
  close: "Inquiry closed",
  request: "Change requested",
  initiate: "Change initiated",
  convert: "Inquiry converted to a change",
  accept: "Change accepted",
  decline: "Request declined",
  details: "Information requested",
  resubmit: "Change resubmitted",
  flag: "Operation flagged",
  concern: "Concern raised",
  resolve: "Concern reviewed",
  complete: "Action completed",
  checklist: "Release checklist saved",
  release: "Change released",
};

// Routing uses the administrator as a fallback when a part has no owner.
// Only switch the displayed viewer after routing, so opening the same part
// as a different employee cannot change who receives a request.
function forViewer(data, owner) {
  return owner.teamMember
    ? { ...data, personId: owner.personId, fixedPersonId: owner.personId }
    : data;
}
export async function changeQueue(env, owner) {
  return forViewer((await changeContext(env, owner.id)).queue, owner);
}
async function load(
  env,
  project,
  itemId,
  owner,
  item = null,
  checklist = false,
) {
  const db = env.WORKSHOP_DB;
  const context = await changeContext(env, owner.id, {
    projectId: project.id,
    itemId,
  });
  const { scope } = context;
  if (scope.revision !== project.revision) throw new CommandConflict();
  if (checklist) {
    const current = item || (await itemContext(db, project.id, itemId)).item;
    scope.checklist = await buildChecklist(db, project, current, scope);
  }
  return context;
}

export async function partChanges(env, project, id, owner) {
  return forViewer(
    (await load(env, project, id, owner, null, true)).scope,
    owner,
  );
}
const fileSet = (record) => [
  ...new Set([
    ...record.fileIds,
    ...record.questions.flatMap((q) => q.fileIds),
  ]),
];

async function verifyImages(db, projectId, record) {
  const ids = fileSet(record);
  if (!ids.length) return;
  const files = await rows(
    db,
    "SELECT id,content_type,size FROM engine_files WHERE project_id=? AND state='ready' AND id IN(SELECT value FROM json_each(?))",
    projectId,
    JSON.stringify(ids),
  );
  if (
    files.length !== ids.length ||
    files.some(
      (f) =>
        !f.size ||
        !/^image\/(jpeg|png|webp|gif|avif|heic|heif)$/.test(f.content_type),
    )
  )
    throw Error("Choose a saved image from this part's workspace.");
}

function writeRecord(w, context, record, owner) {
  const { scope } = context;
  const { action, actorId, participantId, participantName, recordedByName } =
    record.history.at(-1);
  const payload = {
    changeId: record.id,
    partId: scope.partId,
    sequence: context.sequence(record.id) + 1,
    action,
    actorId,
    participantId,
    participantName,
    recordedBy: owner.displayName?.trim() || recordedByName || owner.id,
    record,
    source: {
      id: scope.itemId,
      name: scope.name,
      part_number: scope.part_number,
    },
  };
  const eventId = addEvent(
    w,
    scope.projectId,
    scope.itemId,
    "part_change",
    labels[action],
    payload,
    record.what.slice(0, 300),
  );
  addFileLinks(
    w,
    scope.projectId,
    { event_id: eventId },
    fileSet(record).map((id) => ({ id })),
  );
  return eventId;
}
function checkRouting(scope, body) {
  if (
    body.routingVersion !== undefined &&
    body.routingVersion !== scope.routingVersion
  )
    throw new CommandConflict(
      "Responsibilities changed. Refresh and check who should receive this change.",
    );
}

// Link a new request only to an existing change on another owned part. Keep
// the original request as evidence even after that part advances a revision.
async function linkedGuard(db, owner, parent) {
  if (!parent) return null;
  const source = await statement(
    db,
    `WITH heads AS (${currentHeads("p.owner_id=? AND json_extract(e.payload,'$.changeId')=?")})
  SELECT c.storage_id,p.revision ${headJoin}
  JOIN engine_company_parts c ON c.storage_id=h.project_id AND c.item_id=h.item_id
  JOIN engine_projects p ON p.id=c.storage_id
  WHERE c.part_id=? AND json_extract(e.payload,'$.record.state')='accepted'`,
    owner.id,
    parent.changeId,
    parent.partId,
  ).first();
  if (!source)
    throw new CommandConflict("Choose an accepted change on a related part.");
  return (w) =>
    w.require(
      "EXISTS(SELECT 1 FROM engine_projects WHERE id=? AND owner_id=? AND revision=?)",
      source.storage_id,
      owner.id,
      source.revision,
    );
}

export async function saveChange(env, input, project, itemId, body, owner) {
  const db = env.WORKSHOP_DB;
  const { item } = await itemContext(db, project.id, itemId);
  const context = await load(
    env,
    project,
    itemId,
    owner,
    item,
    body.action === "checklist",
  );
  const { scope } = context;
  checkRouting(scope, body);
  const prior = body.changeId
    ? scope.records.find((row) => row.id === body.changeId)
    : null;
  if (body.changeId && !prior)
    throw new ProjectNotFound("Change not found on this part.");
  const changeId = prior?.id || crypto.randomUUID();
  const command =
    body.action === "checklist"
      ? { ...body, checklist: normalizeChecklist(scope, body, true) }
      : body;
  const record = transition(scope, prior, command, {
    at: new Date().toISOString(),
    actorId: input.actorId,
    participantId: body.participantId ?? scope.personId,
    recordedById: owner.teamMember ? owner.personId : scope.personId,
    changeId,
  });
  await verifyImages(db, project.id, record);
  const guard = !prior && (await linkedGuard(db, owner, record.linkedFrom));
  return commitProjectCommand(db, input, (w) => {
    context.guard(w);
    if (guard) guard(w);
    const eventId = writeRecord(w, context, record, owner);
    return { changeId, itemId, eventId, state: record.state };
  });
}

// A concurrent edit in a different workspace can change the set of parents
// or withdraw a linked request while the owner is confirming the checklist.
const companyVersions = `SELECT json_group_object(id,revision) AS token FROM (
 SELECT p.id,p.revision FROM engine_projects p WHERE p.owner_id=? AND p.restore_job_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id) ORDER BY p.id)`;

export async function releaseChanges(db, env, project, item, body, owner) {
  if (!(await formalPending(db, project.id, item.id))) {
    if (body.checklist)
      throw new CommandConflict(
        "The pending changes have moved. Refresh before releasing.",
      );
    return null;
  }
  const baseline = await statement(db, companyVersions, owner.id).first();
  const context = await load(env, project, item.id, owner, item, true);
  const { scope } = context;
  checkRouting(scope, body);
  const accepted = scope.records.filter((row) => row.state === "accepted");
  if (
    !accepted.length ||
    scope.records.some((row) => ["requested", "details"].includes(row.state))
  )
    throw new CommandConflict(
      "Resolve each open request before releasing this part.",
    );
  if (accepted.some((row) => row.concerns.some((c) => !c.resolution)))
    throw new CommandConflict(
      "Review all open concerns before releasing this part.",
    );
  if (
    accepted.some((row) =>
      row.actions.some((a) => a.due === "release" && !a.done),
    )
  )
    throw new CommandConflict("Complete every action due before release.");
  if (
    (body.participantId ?? scope.personId) !== scope.ownerId ||
    !scope.ownerId
  )
    throw new CommandConflict(
      "The current part owner must confirm the release checklist.",
    );
  const checklist = confirmChecklist(scope, body);
  const participantName = scope.people.find(
    (p) => p.id === scope.ownerId,
  )?.name;
  const recordedById = owner.teamMember ? owner.personId : scope.personId;
  const recordedByName =
    scope.people.find((p) => p.id === recordedById)?.name ||
    owner.displayName ||
    owner.id;
  return {
    evidence: {
      checklist,
      changeIds: accepted.map((c) => c.id),
      flags: accepted.flatMap((c) =>
        c.flags.map((f) => ({ ...f, changeId: c.id })),
      ),
    },
    write(w, releaseId) {
      context.guard(w);
      w.require("(" + companyVersions + ")=?", owner.id, baseline.token);
      for (const record of accepted) {
        const entry = {
          action: "release",
          actorId: owner.id,
          participantId: scope.ownerId,
          participantName,
          recordedById,
          recordedByName,
          at: w.createdAt,
          releaseId,
          level: item.revision_level,
        };
        writeRecord(
          w,
          context,
          {
            ...record,
            state: "released",
            issuedReleaseId: releaseId,
            issuedLevel: item.revision_level,
            updatedAt: w.createdAt,
            history: [...record.history, entry],
          },
          owner,
        );
      }
    },
  };
}
