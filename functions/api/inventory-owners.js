import { canProduce, requireAccess } from "./inventory-access.js";
// Manufacturing ownership governs future automatic releases. A released job
// keeps the people on its own operating plan.
import { projectEngineSchemaReady } from "./project-engine-migrations.js";
import { statement } from "./project-state.js";

function fail(message, status = 400) {
  throw Object.assign(Error(message), { status });
}

// A People edit can archive a previously unassigned recipient without
// advancing the inventory revision. Read the settings version before the
// directory and pin it until the entire selection has been admitted.
export async function guardOwnerDirectory(db, identity, guard) {
  if (!(await projectEngineSchemaReady(db)))
    fail("Reopen Parts to load the latest assignments.", 409);
  if (!identity.refreshPeople) return;
  const settings = await db
    .prepare("SELECT revision FROM website_settings WHERE id='global'")
    .first();
  if (
    !settings ||
    (await identity.refreshPeople()).revision !== identity.directory.revision
  )
    fail("People changed. Refresh and review your selection.", 409);
  guard.guard +=
    " AND (SELECT revision FROM website_settings WHERE id='global')=?";
  guard.values.push(settings.revision);
}

function targetKey(target) {
  if (!target || typeof target !== "object" || Array.isArray(target))
    fail("Choose a valid part.");
  const { partId, productId, expectedProductRevision } = target;
  if (productId !== undefined) {
    if (
      partId !== undefined ||
      typeof productId !== "string" ||
      !productId.trim() ||
      productId.length > 180 ||
      !Number.isSafeInteger(expectedProductRevision) ||
      expectedProductRevision < 1
    )
      fail("Choose a current Workshop product.");
    return "productId";
  }
  if (
    typeof partId !== "string" ||
    !/^[a-f0-9]{32}$/.test(partId) ||
    expectedProductRevision !== undefined
  )
    fail("Choose a company part.");
  return "partId";
}

export async function assignManufacturingOwners(
  db,
  ownerId,
  state,
  command,
  team,
  stamp,
  revisions,
  identity,
) {
  const bulk = command.action === "setManufacturingOwners";
  const { personId } = command;
  const targets = bulk ? command.targets : [command];
  if (!Array.isArray(targets) || !targets.length)
    fail("Select at least one part.");
  if (
    (bulk && !personId) ||
    (personId !== "" &&
      !team.people.some((p) => p.id === personId && !p.archived))
  )
    fail("Choose an active manufacturing owner.");
  const current = new Map(
    state.manufacturingOwners.map((row) => [
      row.partId ? "partId:" + row.partId : "productId:" + row.productId,
      row,
    ]),
  );
  const seen = new Set(),
    parts = [],
    changes = [];
  for (const target of targets) {
    const field = targetKey(target);
    const id = target[field];
    const key = field + ":" + id;
    if (seen.has(key)) fail("Select each part only once.");
    seen.add(key);
    if (field === "partId") parts.push(id);
    else {
      if (identity) requireAccess(canProduce(identity, false));
      if (!personId) fail("Choose an active manufacturing owner.");
    }
    const existing = current.get(key);
    if (bulk) {
      if (!Object.hasOwn(target, "expectedOwnerId"))
        fail("Include the current owner of each selected part.");
      if ((existing?.personId || null) !== target.expectedOwnerId)
        fail(
          "Manufacturing ownership changed. Refresh and review your selection.",
          409,
        );
      if (existing?.personId === personId) continue;
    }
    if (!personId && existing?.personId)
      fail(
        "Choose a replacement manufacturing owner to transfer this responsibility.",
      );
    changes.push({ existing, field, id });
  }

  if (
    parts.length !== targets.length &&
    !(
      await db.prepare("PRAGMA table_info(workshop_products)").all()
    ).results.some((c) => c.name === "library_project_id")
  )
    fail("Reopen Parts to load the Workshop listing.", 409);

  // One lookup for all original definitions. The inventory transaction
  // rechecks each source project's revision through the route guard.
  if (parts.length) {
    const { results } = await statement(
      db,
      `SELECT p.id,p.revision,i.is_assembly
        FROM engine_company_parts c JOIN engine_projects p ON p.id=c.storage_id
        JOIN engine_items i ON i.project_id=p.id AND i.id=c.item_id
        WHERE c.part_id IN (SELECT value FROM json_each(?))
          AND p.owner_id=? AND p.restore_job_id IS NULL
          AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)
          AND (NOT EXISTS(SELECT 1 FROM engine_occurrences o WHERE o.project_id=c.storage_id AND o.item_id=c.item_id)
            OR EXISTS(SELECT 1 FROM engine_occurrences o WHERE o.project_id=c.storage_id AND o.item_id=c.item_id AND o.removed_at IS NULL)
            OR EXISTS(SELECT 1 FROM engine_detached_parts d WHERE d.part_id=c.part_id))`,
      JSON.stringify(parts),
      ownerId,
    ).all();
    if (results.length !== parts.length)
      fail("A selected part is unavailable. Refresh Parts and try again.", 404);
    for (const project of results) {
      if (identity) requireAccess(canProduce(identity, project.is_assembly));
      revisions.set(project.id, project.revision);
    }
  }
  for (const { existing, field, id } of changes) {
    const row = {
      recordType: "manufacturingOwner",
      [field]: id,
      personId,
      ...stamp,
    };
    if (existing) Object.assign(existing, row);
    else state.manufacturingOwners.push({ id: crypto.randomUUID(), ...row });
  }
  if (bulk) return { changedCount: changes.length };
  return command.partId
    ? { partId: command.partId }
    : { productId: command.productId };
}

// Each group uses a single bound JSON array and the same transaction receipt.
// Keep the stored bytes exactly as serialized by the application.
export function ownerWrites(db, ownerId, owners, snapshot, gate, gateValues) {
  const writes = [];
  let rows = [],
    size = 0;
  function flush() {
    writes.push(
      statement(
        db,
        `INSERT INTO inventory_routes(owner_id,kind,id,payload)
      SELECT ?,'batches',json_extract(value,'$.id'),value
      FROM json_each(?) WHERE ${gate}
      ON CONFLICT(owner_id,kind,id) DO UPDATE SET payload=excluded.payload`,
        ownerId,
        "[" + rows.join(",") + "]",
        ...gateValues,
      ),
    );
    rows = [];
    size = 0;
  }
  for (const row of owners) {
    const payload = JSON.stringify(row);
    if (snapshot.get("manufacturingOwners" + row.id) === payload) continue;
    if (rows.length && size + payload.length > 250000) flush();
    rows.push(payload);
    size += payload.length + 1;
  }
  if (rows.length) flush();
  return writes;
}
