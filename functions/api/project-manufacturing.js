import { checkRouteChange } from "./project-access.js";
import {
  hasOpenBuild,
  newManufacturingSetup,
  manufacturingReferences,
  normalizeManufacturing,
  productionSetup,
  normalizeManufacturingTemplates,
  supportedManufacturingPhoto,
} from "../../assets/manufacturing/model.js";
import { loadInventory } from "./inventory-store.js";
import { managedOperations } from "./route-tasks.js";
import { readDirectory } from "./team-directory.js";
import { validateOperationSpecs } from "./operation-verification.js";
import { itemSupply } from "../../assets/project-sourcing.js";
import { normalizeOverview } from "../../assets/project-overview-model.js";
import {
  canonicalJSON,
  CommandConflict,
  commitProjectCommand,
} from "./project-command.js";
import {
  itemContext,
  rows,
  statement,
  text,
  unchangedProject,
} from "./project-state.js";

// Manufacturing edits may change instructions, costs and unstarted work.
// Project task actions and linked inventory transactions own progress.
async function validateAssignments(
  db,
  env,
  owner,
  item,
  operations,
  previous = [],
) {
  const saved = new Map(previous.map((op) => [op.id, op]));
  const locked = previous.filter((op) => op.progress);
  const ordered = operations.filter((op) => op.title);
  const identity = [
    "id",
    "title",
    "source",
    "department",
    "assigneeId",
    "assignee",
    "vendorId",
    "vendor",
  ];
  if (
    locked.some((op, i) =>
      identity.some((key) => ordered[i]?.[key] !== op[key]),
    )
  )
    throw Error(
      "Reopen started operations in My tasks before moving, removing or reassigning them.",
    );
  // A linked draft can reserve an upcoming operation. Keep its identity
  // and sequence stable even while an earlier operation is still in work.
  const changed = previous
    .filter((op) => op.title)
    .filter(
      (op, i) =>
        !op.progress && identity.some((key) => ordered[i]?.[key] !== op[key]),
    );
  if (changed.length) {
    const linked = managedOperations(await loadInventory(db, owner, "tasks"));
    if (changed.some((op) => linked(item.project_id, item.id, op.id)))
      throw Error(
        "Finish the linked batch or release the purchase order before changing this operation.",
      );
  }
  let directory;
  const team = () => (directory ??= readDirectory(env, owner));
  for (const op of operations) {
    const old = saved.get(op.id);
    if (
      canonicalJSON(old?.progress ?? null) !==
      canonicalJSON(op.progress ?? null)
    )
      throw Error("Update operation progress in My tasks.");
    for (const [field, kind] of [
      ["assignee", "people"],
      ["vendor", "vendors"],
    ]) {
      const key = field + "Id";
      if (!op[key] || (op[key] === old?.[key] && op[field] === old?.[field]))
        continue;
      const entry = (await team())[kind].find((entry) => entry.id === op[key]);
      if (!entry || entry.archived)
        throw Error(
          "Choose an active " +
            (field === "vendor" ? "vendor" : "person") +
            " from Website settings.",
        );
      op[field] = entry.name;
    }
  }
  await validateOperationSpecs(db, item, operations, saved, team);
}

// Older tabs save whole plans without newer fields. Match steps by ID
// across moves, and let timing-aware editors remove a priority override
// without confusing that deliberate reset with an old tab's omission.
function retainSettings({ plan, includesTiming }, prior) {
  if (!prior || !Array.isArray(plan?.operations)) return plan;
  const saved = new Map(prior.operations.map((op) => [op.id, op]));
  const legacy = includesTiming !== true;
  return {
    ...plan,
    ...(legacy && plan.priority === undefined && { priority: prior.priority }),
    partNotes: plan.partNotes === undefined ? prior.partNotes : plan.partNotes,
    operations: plan.operations.map((op) => {
      const old = saved.get(op?.id);
      if (!old) return op;
      const next = { ...op };
      if (op.partNotes === undefined) next.partNotes = old.partNotes;
      if (legacy) {
        if (op.priority === undefined) next.priority = old.priority;
        // Never transplant lead times or rush fees to a different shop.
        if (
          op.timing === undefined &&
          op.source === old.source &&
          (op.vendorId || op.vendor || "") ===
            (old.vendorId || old.vendor || "")
        )
          next.timing = old.timing;
      }
      return next;
    }),
  };
}

export async function saveManufacturing(
  db,
  input,
  project,
  itemId,
  data,
  env,
  user,
) {
  const { item } = await itemContext(db, project.id, itemId, {
    occurrenceId: data.occurrenceId,
    requireOccurrence: true,
  });
  const selection = await statement(
    db,
    "SELECT id FROM engine_selections WHERE project_id=? AND id=?",
    project.id,
    itemId,
  ).first();
  if (item.kind !== "part" || itemSupply(item, selection) !== "made")
    throw Error("Manufacturing is available on made-in-house parts.");

  const prior = item.fields.manufacturing;
  const draft = normalizeManufacturing(retainSettings(data, prior));
  checkRouteChange(user, prior, draft, !!item.is_assembly);
  if (draft.partNotes !== prior?.partNotes) {
    const pin = await statement(
      db,
      "SELECT 1 FROM engine_item_links WHERE project_id=? AND item_id=?",
      project.id,
      itemId,
    ).first();
    if (pin) throw Error("Save part notes on the original part.");
  }
  if (item.is_assembly && !draft.workOrders)
    throw Error("Use work orders for assembly manufacturing.");
  if (prior?.workOrders && !draft.workOrders)
    throw Error("This setup uses work orders. Reload before making changes.");
  // A saved single build may still be finished or converted. A blank or
  // completed plan must never put a new batch of tasks straight in the queue.
  if (
    !draft.workOrders &&
    (!prior || (!hasOpenBuild(prior) && hasOpenBuild(draft)))
  )
    throw new CommandConflict(
      "Reload this part and use Work Orders to start a new build, even for one piece.",
    );
  let previous = prior;
  if (draft.workOrders && prior && !prior.workOrders) {
    const linked = managedOperations(
      await loadInventory(db, input.actorId, "tasks"),
    );
    if (prior.operations.some((op) => linked(project.id, itemId, op.id)))
      throw Error("Finish or cancel the linked batch or purchase order first.");
    previous = productionSetup(prior);
    if (hasOpenBuild(prior) && canonicalJSON(previous) !== canonicalJSON(draft))
      throw Error("Switch to work orders before editing the setup.");
  }
  if (
    canonicalJSON(draft.previousRun ?? null) !==
    canonicalJSON(previous?.previousRun ?? null)
  )
    throw Error("Previous production history cannot be changed.");
  await validateAssignments(
    db,
    env,
    input.actorId,
    item,
    draft.operations,
    previous?.operations,
  );
  // The signed name and drawing version also count toward the plan size limit.
  const plan = draft.operations.some((op) => op.specs)
    ? normalizeManufacturing(draft)
    : draft;
  const overview = normalizeOverview(project.overview || {});
  const savedTemplates = overview.manufacturingTemplates || [];
  const library = new Map(
    savedTemplates.map((template) => [template.id, template]),
  );
  for (const template of normalizeManufacturingTemplates(
    data.newTemplates ?? [],
  )) {
    const saved = library.get(template.id);
    if (saved && canonicalJSON(saved) !== canonicalJSON(template))
      throw Error(
        "This manufacturing template is already saved with different content.",
      );
    library.set(template.id, template);
  }
  if (
    manufacturingReferences(plan, "instructions").some((id) => !library.has(id))
  )
    throw Error(
      "An operation refers to a missing manufacturing instruction template.",
    );
  const photos = manufacturingReferences(plan, "photo");
  const found = photos.length
    ? await rows(
        db,
        "SELECT id,content_type FROM engine_files WHERE project_id=? AND state='ready' AND id IN (SELECT value FROM json_each(?))",
        project.id,
        JSON.stringify(photos),
      )
    : [];
  if (
    found.length !== photos.length ||
    found.some((file) => !supportedManufacturingPhoto(file.content_type))
  )
    throw Error("Choose an uploaded photo from this project.");

  const addedTemplates = library.size !== savedTemplates.length;
  const templates = [...library.values()];
  const nextOverview = addedTemplates
    ? normalizeOverview({ ...overview, manufacturingTemplates: templates })
    : overview;
  const result = { plan, templates };
  if (
    !addedTemplates &&
    canonicalJSON(item.fields.manufacturing ?? null) === canonicalJSON(plan)
  )
    return { ...(await unchangedProject(db, project, input)), ...result };
  return commitProjectCommand(db, input, (writer) => {
    // Keep the release guard on edits to an open legacy build, including
    // when the original is released while a pin is being edited.
    if (
      !plan.workOrders &&
      plan.operations.some(
        (op) =>
          !prior.operations.some(
            (saved) => saved.id === op.id && (!op.title || saved.title),
          ),
      )
    )
      writer.require(
        `NOT EXISTS(
        SELECT 1 FROM engine_part_keys k JOIN engine_events e
        ON e.project_id=k.source_project_id AND e.item_id=k.source_item_id AND e.type IN ('part_released','part_release_imported')
        WHERE k.project_id=? AND k.item_id=?)`,
        project.id,
        item.id,
      );
    writer.update(
      "engine_items",
      { fields: JSON.stringify({ ...item.fields, manufacturing: plan }) },
      { project_id: project.id, id: item.id },
    );
    if (addedTemplates)
      writer.update(
        "engine_projects",
        { overview: JSON.stringify(nextOverview) },
        { id: project.id, owner_id: input.actorId },
      );
    return result;
  });
}

// Notes opened through a project pin go to the original definition using the
// original project's revision. Never send the pin's setup back to its source.
export async function savePartNotes(
  db,
  input,
  project,
  itemId,
  { notes },
  user,
) {
  const { item } = await itemContext(db, project.id, itemId);
  checkRouteChange(user, null, null, !!item.is_assembly);
  const source = await statement(
    db,
    "SELECT 1 FROM engine_company_parts WHERE storage_id=? AND item_id=?",
    project.id,
    itemId,
  ).first();
  if (!source || item.kind !== "part")
    throw Error("Save part notes on the original part.");
  if (notes === undefined) throw Error("Enter part notes or clear the field.");
  const value = text(notes, 2000, "Part notes");
  const prior = item.fields.manufacturing;
  if (value === (prior?.partNotes ?? ""))
    return { ...(await unchangedProject(db, project, input)), notes: value };
  const plan = {
    ...(prior ?? newManufacturingSetup()),
    partNotes: value,
  };
  // Check the plan size without normalizing unrelated legacy setup fields.
  normalizeManufacturing(plan);
  return commitProjectCommand(db, input, (writer) => {
    writer.update(
      "engine_items",
      { fields: JSON.stringify({ ...item.fields, manufacturing: plan }) },
      { project_id: project.id, id: item.id },
    );
    return { notes: value };
  });
}
