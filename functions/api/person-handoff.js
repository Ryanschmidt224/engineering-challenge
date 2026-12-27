// Names are labels. A rename retains the ID. Replacing a person reassigns
// only live responsibilities and never moves a login, invite, or signature.
import { checkCollectionTransfer } from "./collection-owners.js";
import { commitDirectory } from "./directory-commit.js";
import { inventoryDuties } from "./inventory-duties.js";
import { projectDuties } from "./project-duties.js";
import { changeDuties } from "./change-duties.js";
import { TeamError, saveDirectory, staleDirectory } from "./team-directory.js";

const key = (name) =>
  name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
const matches = (entry, name) =>
  entry &&
  [entry.name, ...(entry.aliases || [])].some(
    (label) => key(label) === key(name),
  );
const replacementRequired = () =>
  new TeamError(
    409,
    "Choose another active person to transfer these duties before making this change.",
  );

async function ownerSettings(db, next, from, to) {
  const plan = { count: 0, guards: [], writes: [] };
  if (
    !(await db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='website_settings'",
      )
      .first())
  )
    return plan;
  const row = await db
    .prepare("SELECT value,revision FROM website_settings WHERE id='global'")
    .first();
  if (!row) return plan;
  const settings = JSON.parse(row.value);
  const owners = next.people.filter((p) => !p.archived && p.name.length <= 80);
  if (!owners.length || owners.length > 500)
    throw new TeamError(
      409,
      "Keep between 1 and 500 active project owners with names up to 80 characters.",
    );
  const assigned = matches(from, settings.defaultOwner);
  if (assigned && !to) throw replacementRequired();
  if (assigned && to.name.length > 80)
    throw new TeamError(
      400,
      "Choose a name up to 80 characters for a project owner.",
    );
  const selected = assigned
    ? to
    : owners.find((p) => matches(p, settings.defaultOwner)) ||
      owners.find((p) => p.id === next.ownerPersonId) ||
      owners[0];
  settings.owners = owners.map((p) => p.name);
  settings.defaultOwner = selected.name;
  plan.count = assigned ? 1 : 0;
  plan.guards.push({
    sql: "EXISTS(SELECT 1 FROM website_settings WHERE id='global' AND revision=?)",
    values: [row.revision],
  });
  if (JSON.stringify(settings) !== row.value)
    plan.writes.push(
      db
        .prepare(
          "UPDATE website_settings SET value=?,revision=? WHERE id='global'",
        )
        .bind(JSON.stringify(settings), crypto.randomUUID()),
    );
  return plan;
}

export async function savePersonEdit(env, current, prior, body) {
  const db = env.WORKSHOP_DB,
    { data } = current;
  const { action, id, transferTo } = body;
  let from, to;
  if (action === "rename") {
    from = prior.people.find((p) => p.id === id);
    to = data.people.find((p) => p.id === id);
  } else if (
    action === "archive" ||
    (action === "setOwner" && prior.ownerPersonId !== id)
  ) {
    from = prior.people.find(
      (p) => p.id === (action === "archive" ? id : prior.ownerPersonId),
    );
    if (from && action === "setOwner" && id && transferTo !== id)
      throw replacementRequired();
    if (transferTo) {
      to = data.people.find((p) => p.id === transferTo && !p.archived);
      if (
        !to ||
        !from ||
        to.id === from.id ||
        (action === "setOwner" && id !== to.id)
      )
        throw replacementRequired();
      const entry = data.people.find((p) => p.id === from.id);
      entry.transferredTo = to.id;
      entry.transferredAt = new Date().toISOString();
    }
  }
  await checkCollectionTransfer(env, prior, body);
  if (!db) return saveDirectory(env, current);
  const args = [db, prior.ownerId, from, to || null, prior];
  const plans = await Promise.all([
    ownerSettings(db, data, from, to),
    ...(from
      ? [
          projectDuties(...args),
          inventoryDuties(...args),
          changeDuties(...args),
        ]
      : []),
  ]);
  if (from && !to && plans.some((p) => p.count > 0))
    throw replacementRequired();
  const writes = plans.flatMap((p) => p.writes);
  const guards = plans.flatMap((p) => p.guards);
  if (!writes.length && !guards.length) return saveDirectory(env, current);
  if (!(await commitDirectory(env, current, prior, { writes, guards })))
    throw staleDirectory();
}
