import { canEdit } from "../../assets/department-access.js";
import { inventoryAccess, requireAccess } from "./inventory-access.js";
import {
  configurationOptions,
  configurationPresets,
  validateConfiguration,
} from "../../assets/configuration-model.js";
import { listsKey, readLists } from "./part-migration-store.js";
import { validOrganization } from "./part-organization.js";
import { canonicalJSON } from "./project-command.js";
import { statement } from "./project-state.js";
export { configurationSnapshot } from "../../assets/configuration-model.js";

function fail(message, status = 409) {
  throw Object.assign(Error(message), { status });
}

async function sources(db, ownerId, state, rule, revisions) {
  const stocks = new Map(state.items.map((i) => [i.id, i]));
  const ids = configurationOptions(rule).map((o) => {
    const row = stocks.get(o.stockId);
    return row.partId || state.partAliases?.[row.projectId + "/" + row.itemId];
  });
  // A collection is a list of references, not a permission boundary. Check
  // every referenced drawing against the owner in one read, then admit the
  // setup only if the same engineering revisions still exist at commit.
  const { results } = await statement(
    db,
    `SELECT p.id,p.revision FROM engine_company_parts c
     JOIN engine_projects p ON p.id=c.storage_id
     JOIN engine_items i ON i.project_id=c.storage_id AND i.id=c.item_id
     WHERE c.part_id IN (SELECT value FROM json_each(?))
       AND p.owner_id=? AND p.restore_job_id IS NULL
       AND i.kind='part' AND i.is_tool=0 AND trim(i.part_number)<>''
       AND json_type(i.fields,'$.assemblyConfig') IS NULL
       AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)
       AND (NOT EXISTS(SELECT 1 FROM engine_occurrences o WHERE o.project_id=c.storage_id AND o.item_id=c.item_id)
          OR EXISTS(SELECT 1 FROM engine_occurrences o WHERE o.project_id=c.storage_id AND o.item_id=c.item_id AND o.removed_at IS NULL)
          OR EXISTS(SELECT 1 FROM engine_detached_parts d WHERE d.part_id=c.part_id))`,
    JSON.stringify(ids),
    ownerId,
  ).all();
  if (results.length !== ids.length)
    fail(
      "Offer active, numbered physical parts or assemblies. Review the selected stock in Parts.",
    );
  for (const row of results) revisions.set(row.id, row.revision);
}

// Named builds are shortcuts. Updating one should never force a sales rep to
// renegotiate a revision when the parts, terms and assembly times are identical.
function spec(rule) {
  const { id, revision, recordType, presets, createdAt, updatedAt, ...fields } =
    rule;
  return canonicalJSON(fields);
}

export async function saveConfiguration(
  db,
  bucket,
  identity,
  state,
  input,
  now,
  revisions,
) {
  requireAccess(canEdit(inventoryAccess(identity), "Engineering"));
  if (!input || typeof input !== "object" || Array.isArray(input))
    fail("Enter the configuration details.", 400);
  const prior = state.configurations.find((c) => c.id === input.id);
  if (input.id || input.revision) {
    if (!prior || input.revision !== prior.revision)
      fail("This configuration changed. Reload before editing.");
  }
  if (input.archived !== undefined && typeof input.archived !== "boolean")
    fail("Choose whether to archive this configuration.", 400);
  let saved;
  if (input.archived) {
    // Allow retirement even if the authoring collection was later removed.
    // Never accept replacement options on this validation-free path.
    if (!prior || prior.archived) fail("Choose an active configuration.");
    saved = { ...prior, archived: true };
  } else if (
    prior &&
    !prior.archived &&
    spec(input) === spec(prior) &&
    Array.isArray(input.presets)
  ) {
    // Saving a shortcut reuses an already-published offer. Re-reading a later
    // authoring list could strand a valid build if that list was removed.
    saved = { ...prior, presets: configurationPresets(prior, input.presets) };
  } else {
    const obj = await bucket.get(listsKey(identity.ownerId));
    if (!obj)
      fail("Create a collection in Parts before setting up your choices.");
    const { data } = await readLists(obj, db, identity.ownerId);
    if (!validOrganization(data))
      fail("Review the saved collections in Parts.");
    saved = validateConfiguration(input, state, data.collections);
    await sources(db, identity.ownerId, state, saved, revisions);
  }
  const revision = prior
    ? prior.revision + (spec(saved) === spec(prior) ? 0 : 1)
    : 1;
  const record = {
    ...saved,
    id: prior?.id ?? crypto.randomUUID(),
    recordType: "salesConfiguration",
    revision,
    createdAt: prior?.createdAt ?? now,
    updatedAt: now,
  };
  if (prior) Object.assign(prior, record);
  else state.configurations.push(record);
  return { configurationId: record.id, configurationRevision: revision };
}
