import { librarySource, prepareCompositionPins } from "./item-library-use.js";
import { validateAssemblyConfig } from "../../assets/assembly-config-model.js";
import { projectTree } from "../../assets/project-tree-model.js";
import { normalizeOccurrence } from "../../assets/project-item-model.js";
import { checkManualNumber } from "../../assets/project-numbering.js";
import { buildRouting, routingAttachments } from "./assembly-routing.js";
import { numberPlan } from "./project-part-numbers.js";
import {
  canonicalJSON,
  CommandConflict,
  commitProjectCommand,
} from "./project-command.js";
import { loadProjectTree } from "./project-placements.js";
import {
  addEvent,
  configurationPlan,
  currentEngineeringFile,
  itemDetails,
  rows,
  statement,
  storedBuild,
  storedItem,
  unchangedProject,
} from "./project-state.js";

// A master can contain mutually exclusive alternatives. Turning a previously
// stocked or released item into that template would change what every unit
// on the shelf means. Test all aliases again at the command boundary.
async function checkMaster(db, project, itemId) {
  const exists = await statement(
    db,
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='inventory_records'",
  ).first();
  const condition = exists
    ? {
        sql: `NOT EXISTS(SELECT 1 FROM engine_part_keys k JOIN inventory_records r
        ON r.owner_id=k.owner_id AND r.kind='items'
        AND (json_extract(r.payload,'$.partId')=k.part_id OR
          (json_extract(r.payload,'$.projectId')=k.project_id AND json_extract(r.payload,'$.itemId')=k.item_id))
        WHERE k.source_project_id=? AND k.source_item_id=?)`,
        values: [project.id, itemId],
      }
    : {
        sql: "NOT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='inventory_records')",
        values: [],
      };
  if (
    !(await statement(
      db,
      "SELECT 1 WHERE " + condition.sql,
      ...condition.values,
    ).first())
  )
    throw new CommandConflict(
      "This assembly already has inventory tracking. Create a separate master so existing stock keeps its identity.",
    );
  if (
    await statement(
      db,
      "SELECT 1 FROM engine_events WHERE project_id=? AND item_id=? AND type IN ('part_released','part_release_imported')",
      project.id,
      itemId,
    ).first()
  )
    throw new CommandConflict(
      "This assembly has a released revision. Create a separate master to preserve existing builds.",
    );
  return (w) => w.require(condition.sql, ...condition.values);
}

async function choices(db, project, tree, root) {
  const sources = await rows(
    db,
    `SELECT l.item_id,l.source_project_id,l.source_item_id,
   json_extract(i.fields,'$.assemblyConfig') AS config
   FROM engine_item_links l JOIN engine_items i ON i.project_id=l.source_project_id AND i.id=l.source_item_id
   WHERE l.project_id=? AND i.is_assembly=1`,
    project.id,
  );
  const links = new Map(sources.map((r) => [r.item_id, r]));
  const options = (tree.children.get(root.id) || [])
    .filter(tree.active)
    .flatMap((row) => {
      const item = tree.definitions.get(row.item_id);
      if (item.kind !== "part" || item.is_tool) return [];
      const link = links.get(item.id);
      return [
        {
          ...row,
          assemblyConfig: link
            ? JSON.parse(link.config)
            : item.fields.assemblyConfig,
          link,
        },
      ];
    });
  return { options, links, sources };
}
// A legacy collection may refer to a subassembly which lives in different
// storage. Use the same engineering pins as Add component and never require
// a temporary placement, a second save or a stock record to resolve it.
async function nestedPins(db, input, project, publish, options) {
  const branches = new Map(),
    pending = new Map(),
    plans = [];
  for (const build of publish)
    for (const component of build.components) {
      const choice = options.get(component.occurrenceId);
      if (!choice.link || !component.buildId) continue;
      const member = choice.assemblyConfig.builds.find(
        (b) => b.id === component.buildId,
      );
      if (branches.has(member.itemId)) continue;
      const context = await librarySource(
        db,
        input,
        project,
        {
          sourceProjectId: choice.link.source_project_id,
          sourceItemId: member.itemId,
          sourceOccurrenceId: member.rootId,
        },
        true,
      );
      const { from, sourceRow } = context;
      const buildRef = from.definitions.get(sourceRow.item_id).fields
        .assemblyBuild;
      if (
        !from.active(sourceRow) ||
        buildRef?.buildId !== member.id ||
        buildRef.itemId !== choice.link.source_item_id
      )
        throw new CommandConflict(
          "The nested configuration changed. Reopen Parts and review the assembly.",
        );
      const plan = await prepareCompositionPins(
        db,
        input,
        project,
        context,
        from.subtree(sourceRow.id),
        pending,
      );
      plans.push(plan);
      branches.set(
        member.itemId,
        plan.originals.map((row) => ({
          ...row,
          project_id: project.id,
          item_id: plan.ids.get(row.item_id),
        })),
      );
    }
  return { branches, plans, pending };
}
function copyBranch(tree, rootId, component, choice, refs) {
  let branch;
  if (choice.assemblyConfig) {
    const member = choice.assemblyConfig.builds.find(
      (b) => b.id === component.buildId,
    );
    if (choice.link) branch = refs.branches.get(member.itemId);
    else {
      const source = tree.placements.get(member.rootId);
      if (
        !source ||
        !tree.active(source) ||
        source.item_id !== member.itemId ||
        tree.definitions.get(source.item_id)?.fields.assemblyBuild?.buildId !==
          component.buildId
      )
        throw Error("Review the selected nested configuration.");
      branch = tree.subtree(source.id);
    }
  } else branch = tree.subtree(choice.id);
  // Map by placement, even for two references to the same part. Never copy
  // completion state, active job assignments or the upper assembly quantity.
  const ids = new Map(branch.map((row) => [row.id, crypto.randomUUID()]));
  return branch.map((row, i) => {
    if (
      tree.definitions.get(row.item_id)?.fields.assemblyConfig ||
      refs.links.get(row.item_id)?.config
    )
      throw Error(
        "Resolve the nested configuration on the selected subassembly first.",
      );
    return {
      id: ids.get(row.id),
      project_id: row.project_id,
      item_id: row.item_id,
      parent_id: i ? ids.get(row.parent_id) : rootId,
      sort_order: i ? row.sort_order : choice.sort_order,
      ...storedBuild(
        normalizeOccurrence({
          quantity: i ? row.quantity : component.quantity,
          unit: row.unit,
          hidden: !!row.hidden,
        }),
      ),
    };
  });
}

export async function saveAssemblyConfigurations(
  db,
  input,
  project,
  itemId,
  data,
) {
  const tree = await loadProjectTree(db, project.id);
  const master = tree.definitions.get(itemId),
    root = tree.placements.get(data.occurrenceId);
  if (
    !master?.is_assembly ||
    master.kind !== "part" ||
    master.is_tool ||
    master.fields.assemblyBuild ||
    !root ||
    !tree.active(root) ||
    root.item_id !== itemId ||
    root.id !== data.config?.rootId ||
    project.archived_at ||
    (await statement(
      db,
      "SELECT 1 FROM engine_item_links WHERE project_id=? AND item_id=?",
      project.id,
      itemId,
    ).first())
  )
    throw Error("Choose an active original assembly in Parts.");
  const prior = master.fields.assemblyConfig;
  const guard = await checkMaster(db, project, itemId);
  const refs = await choices(db, project, tree, root);
  if (!prior) {
    // An existing configuration can already contain this otherwise ordinary
    // assembly. Preserve that published structure instead of nesting a master.
    for (const row of tree.placements.values())
      if (
        row.item_id === itemId &&
        tree.active(row) &&
        tree
          .path(row)
          .some((r) => tree.definitions.get(r.item_id).fields.assemblyBuild)
      )
        throw new CommandConflict(
          "This part already belongs to a numbered build. Create a separate master.",
        );
  }
  const plan = master.fields.manufacturing;
  const config = validateAssemblyConfig(
    data.config,
    refs.options,
    (plan?.operations || []).filter((op) => op.title).map((op) => op.id),
    prior,
  );
  if (prior && canonicalJSON(config) === canonicalJSON(prior))
    return {
      ...(await unchangedProject(db, project, input)),
      itemId,
      occurrenceId: root.id,
      config,
    };
  const publish = config.builds.filter((b) => b.number && !b.itemId);
  const numbers = publish.length ? await numberPlan(db, project) : null;
  const writes = [],
    definitions = [...tree.definitions.values()],
    placements = [...tree.placements.values()];
  const options = new Map(refs.options.map((row) => [row.id, row]));
  const nested = await nestedPins(db, input, project, publish, options);
  refs.branches = nested.branches;
  for (const { id, details, original } of nested.pending.values())
    definitions.push({
      ...details,
      id,
      project_id: project.id,
      revision_level: original.revision_level,
    });
  for (const build of publish) {
    numbers.checkNumber(build.number);
    build.itemId = crypto.randomUUID();
    build.rootId = crypto.randomUUID();
    const assemblyBuild = {
      projectId: project.id,
      itemId,
      rootId: root.id,
      buildId: build.id,
      name: build.name,
      masterNumber: master.part_number,
      occurrenceId: build.rootId,
    };
    const details = itemDetails({
      ...master,
      part_number: build.number,
      name: master.name.slice(0, 177 - build.name.length) + " · " + build.name,
      fields: { supply: "made", assemblyBuild },
    });
    checkManualNumber(project, details, null);
    const route = buildRouting(plan, build.operationIds);
    const attachments = await routingAttachments(
      db,
      project.id,
      itemId,
      build.itemId,
      route,
    );
    const item = {
      ...details,
      id: build.itemId,
      project_id: project.id,
      revision_level: 1,
    };
    const occurrence = {
      id: build.rootId,
      item_id: item.id,
      project_id: project.id,
      parent_id: null,
      sort_order: placements.length,
      ...storedBuild(normalizeOccurrence()),
    };
    const children = build.components.flatMap((c) =>
      copyBranch(tree, occurrence.id, c, options.get(c.occurrenceId), refs),
    );
    definitions.push(item);
    placements.push(occurrence, ...children);
    writes.push({
      item,
      details,
      occurrence,
      children,
      attachments,
      route,
      build,
    });
  }
  const updated = {
    ...master,
    fields: { ...master.fields, assemblyConfig: config },
  };
  const proposed = projectTree(
    definitions.map((d) => (d.id === itemId ? updated : d)),
    placements,
  );
  const file = await currentEngineeringFile(db, project.id, itemId);
  const before = await configurationPlan(db, project, master, root, file, {
    additionalItems: writes.flatMap((o) => o.children.map((c) => c.item_id)),
  });
  const cache = { ...before.cache, tree: proposed };
  for (const { id, selection } of nested.pending.values())
    if (selection) cache.selections.set(id, selection);
  const after = await configurationPlan(db, project, updated, root, file, {
    cache,
  });
  for (const out of writes) {
    proposed.subtree(out.occurrence.id);
    out.snapshot = await configurationPlan(
      db,
      project,
      out.item,
      out.occurrence,
      null,
      { cache },
    );
  }
  return commitProjectCommand(db, input, (w) => {
    guard(w);
    numbers?.guard(w);
    for (const plan of nested.plans) plan.writePins(w);
    before.write(w);
    w.update(
      "engine_items",
      { fields: JSON.stringify(updated.fields) },
      { project_id: project.id, id: itemId },
    );
    after.write(w);
    for (const {
      item,
      details,
      occurrence,
      children,
      attachments,
      route,
      build,
      snapshot,
    } of writes) {
      w.insert("engine_items", {
        id: item.id,
        project_id: project.id,
        ...storedItem(details, { fields: { manufacturing: route } }),
        created_at: w.createdAt,
      });
      for (const row of [occurrence, ...children])
        w.insert("engine_occurrences", row);
      attachments(w);
      snapshot.write(w);
      addEvent(
        w,
        project.id,
        item.id,
        "assembly_build",
        "Configuration published",
        { after: snapshot.id, masterId: itemId, buildId: build.id },
        master.part_number + " · " + build.name,
      );
    }
    const eventId = addEvent(
      w,
      project.id,
      itemId,
      "assembly_configurations",
      "Assembly configurations",
      { before: before.id, after: after.id, occurrence_id: root.id },
      publish.length
        ? "Published " + publish.map((b) => b.number).join(", ")
        : "Saved configuration choices",
    );
    return { itemId, occurrenceId: root.id, config, eventId };
  });
}
