import { workspaceFeatures } from "./workspace-features.js";
import { partHref } from "../../assets/part-links.js";
import { projectNameKey } from "../../assets/project-identity.js";
import { readDirectory } from "./team-directory.js";
import { companySources } from "./company-sources.js";
import {
  activityFor,
  indexRecords,
  saveActivity,
  workspaceState,
} from "./company-store.js";
import { canonicalJSON, CommandConflict, sha256 } from "./project-command.js";
import { uuid } from "./project-state.js";

function address(row) {
  if (row.kind === "project")
    return "/project.html?project=" + encodeURIComponent(row.projectId);
  if (row.workshopOnly)
    return "/items.html?" + new URLSearchParams({ q: row.name });
  return (
    partHref(row) +
    (row.operationId ? "&operation=" + encodeURIComponent(row.operationId) : "")
  );
}

function timelines(records, events, directory) {
  const rows = new Map(records.map((row) => [row.id, row]));
  const people = new Map(directory.people.map((p) => [p.id, p]));
  const names = new Map();
  for (const p of directory.people)
    for (const name of [p.name, ...(p.aliases || [])]) {
      const key = projectNameKey(name);
      names.set(key, names.has(key) && names.get(key) !== p.id ? null : p.id);
    }
  for (const row of records) {
    const ownerId = names.get(projectNameKey(row.ownerName)) || null;
    Object.assign(row, {
      ownerId,
      href: address(row),
      flags: [],
      activity: [],
    });
    if (row.kind === "operation" && people.has(row.assigneeId))
      row.assignedTo = people.get(row.assigneeId).name;
  }
  for (const event of events) {
    const { action, author, at, note, to, level, flagId } = event;
    for (const target of event.targets) {
      const row = rows.get(target.id);
      if (!row) continue;
      let summary;
      if (action === "transfer") {
        // Project settings can also change the legacy owner label. A different
        // current label takes precedence over an earlier handoff.
        if (row.kind !== "project" || row.ownerName === to.name) {
          row.ownerId = to.id;
          row.ownerName = to.name;
        }
        summary =
          (event.rename === true && to.id === target.ownerId
            ? "Name updated from "
            : "Ownership transferred from ") +
          (target.name || "Unassigned") +
          " to " +
          to.name;
      } else if (action === "flag") {
        row.flags.unshift({ id: flagId, level, note, createdAt: at, author });
        summary = "Flag added";
      } else {
        row.flags = row.flags.filter((f) => f.id !== flagId);
        summary = "Flag resolved";
      }
      row.activity.unshift({ at, author, summary, note, action });
    }
  }
  const parts = new Map(),
    projects = new Map();
  for (const row of records) {
    if (people.has(row.ownerId)) row.ownerName = people.get(row.ownerId).name;
    if (
      row.ownerName &&
      (!people.has(row.ownerId) || people.get(row.ownerId).archived)
    ) {
      row.needsReview = true;
      row.reviewReason = row.ownerId
        ? "Choose an active owner"
        : "Match this owner to a person";
    }
    if (row.kind === "part") parts.set(row.projectId + "/" + row.itemId, row);
    if (row.kind === "project") projects.set(row.projectId, row);
  }
  for (const row of records) {
    const parent =
      row.kind === "operation"
        ? parts.get(row.projectId + "/" + row.itemId)
        : projects.get(row.parentProjectId);
    if (parent) {
      row.parentId = parent.id;
      row.parentOwnerId = parent.ownerId;
      row.parentOwnerName = parent.ownerName;
    }
  }
}

async function load(env, administrator) {
  const db = env.WORKSHOP_DB;
  const [company, directory] = await Promise.all([
    workspaceState(db, administrator),
    readDirectory(env, administrator),
  ]);
  const [{ projects, parts, operations }, events] = await Promise.all([
    companySources(db, administrator),
    activityFor(db, company),
  ]);
  const sources = [...projects, ...parts, ...operations];
  const sourceVersions = JSON.parse(company.projects);
  if (
    sources.some(
      (r) => r.projectId && sourceVersions[r.projectId] !== r.projectRevision,
    )
  )
    throw new CommandConflict(
      "The project list changed. Refresh to see current responsibilities.",
    );
  const records = await indexRecords(db, company, sources);
  const revision = await sha256(
    JSON.stringify([
      company.id,
      company.version,
      company.projects,
      directory.revision,
      records
        .map((row) => [row.id, row.projectRevision])
        .sort(([a], [b]) => a.localeCompare(b)),
    ]),
  );
  timelines(records, events, directory);
  const people = directory.people.map(
    ({ id, name, position, departments, archived }) => ({
      id,
      name,
      position: position || "",
      departments: departments || [],
      archived,
    }),
  );
  return {
    company,
    events,
    result: {
      workspaceId: company.id,
      revision,
      personId: directory.ownerPersonId,
      people,
      records,
    },
  };
}

const invalid = (message) => {
  throw Object.assign(Error(message), { status: 400 });
};
function prepare(body, { personId, people, records }) {
  const author = people.find((p) => p.id === personId)?.name || "Administrator";
  const { action } = body;
  if (!["transfer", "flag", "resolve"].includes(action))
    invalid("Choose a responsibility action.");
  const ids = action === "transfer" ? body.ids : [body.id];
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length)
    invalid("Select each responsibility once.");
  const byId = new Map(records.map((r) => [r.id, r]));
  const selected = ids.map((id) => byId.get(id));
  if (selected.some((r) => !r))
    throw new CommandConflict("The selection changed. Refresh and review it.");
  if (
    body.note !== undefined &&
    (typeof body.note !== "string" || body.note.length > 1500)
  )
    invalid("Enter a note of up to 1,500 characters.");
  const event = {
    author,
    personId,
    action,
    note: body.note?.trim() || "",
    targets: selected.map((r) => ({
      id: r.id,
      ownerId: r.ownerId,
      name: r.ownerName,
    })),
  };
  const projectIds = [];
  if (action === "transfer") {
    const owner = people.find((p) => p.id === body.ownerId && !p.archived);
    if (!owner) invalid("Choose an active person to receive this work.");
    event.to = { id: owner.id, name: owner.name };
    for (const row of selected)
      if (row.kind === "project") {
        if (owner.name.length > 80)
          invalid("A project owner’s name can have up to 80 characters.");
        projectIds.push(row.projectId);
      }
  } else if (action === "flag") {
    if (!event.note) invalid("Describe the flag.");
    if (!["now", "before_manufacture", "info"].includes(body.level))
      invalid("Choose when to review this flag.");
    event.level = body.level;
    event.flagId = crypto.randomUUID();
  } else {
    const flag = selected[0].flags.find((f) => f.id === body.flagId);
    if (!flag) throw new CommandConflict("The flag is no longer open.");
    event.flagId = flag.id;
    event.note = flag.note;
  }
  return { event, projectIds };
}

export async function responsibilities(
  request,
  env,
  administrator,
  fixedPersonId,
) {
  if (!["GET", "POST"].includes(request.method))
    throw Object.assign(Error("Method not allowed"), { status: 405 });
  if (
    request.method === "POST" &&
    !(await workspaceFeatures(env.WORKSHOP_DB)).team
  )
    throw new CommandConflict("Team management is off in Website settings.");
  const current = await load(env, administrator);
  // Parts only needs the selected definition and the concurrency token.
  // Keep flags, private notes, activity and unrelated assignments off that page.
  const params = new URL(request.url).searchParams;
  const respond = ({ result }) => {
    if (params.get("view") === "part-owner-index") {
      // Resolve a filtered Parts selection with one request and a shared
      // version. Exclude projects, operations, private notes and history.
      return {
        revision: result.revision,
        records: result.records
          .filter(
            (r) =>
              r.kind === "part" &&
              (r.partId || (r.workshopOnly && r.projectRevision)),
          )
          .map((r) => ({
            id: r.id,
            ownerId: r.ownerId,
            ...(r.partId
              ? { partId: r.partId }
              : { productId: r.productId, sourceRevision: r.projectRevision }),
          })),
      };
    }
    if (params.get("view") !== "part-owners")
      return fixedPersonId
        ? { ...result, personId: fixedPersonId, fixedPersonId }
        : result;
    const record = result.records.find(
      (row) =>
        row.kind === "part" &&
        row.projectId === params.get("project") &&
        row.itemId === params.get("item") &&
        (!params.has("partId") || row.partId === params.get("partId")),
    );
    return {
      revision: result.revision,
      record: record
        ? {
            id: record.id,
            ownerId: record.ownerId,
            ownerName: record.ownerName,
          }
        : null,
    };
  };
  if (request.method === "GET") return respond(current);
  const raw = await request.text();
  if (raw.length > 256000) invalid("Choose a smaller selection.");
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    invalid("Check the selected responsibilities.");
  }
  if (!uuid(body?.operationId)) invalid("An operation ID is required.");
  const fingerprint = await sha256(canonicalJSON(body));
  const previous = current.events.find(
    (e) => e.operationId === body.operationId,
  );
  if (previous) {
    if (previous.fingerprint !== fingerprint)
      throw new CommandConflict(
        "This request was already used for a different change.",
      );
    return respond(current);
  }
  if (body.revision !== current.result.revision)
    throw new CommandConflict(
      "Responsibilities changed. Reload and review your selection.",
    );
  if (params.get("view") === "part-owner-index") {
    if (body.action !== "transfer") invalid("Choose an engineering owner.");
    const eligible = new Set(respond(current).records.map((r) => r.id));
    if (!Array.isArray(body.ids) || !body.ids.every((id) => eligible.has(id)))
      invalid("Choose only current parts for this transfer.");
  }
  const { event, projectIds } = prepare(
    body,
    fixedPersonId
      ? { ...current.result, personId: fixedPersonId }
      : current.result,
  );
  await saveActivity(
    env.WORKSHOP_DB,
    administrator,
    current.company,
    event,
    body.operationId,
    fingerprint,
    projectIds,
  );
  return respond(await load(env, administrator));
}
