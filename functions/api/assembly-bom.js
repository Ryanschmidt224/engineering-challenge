import { eligibleStock } from "../../assets/revision-stock.js";
import { buildStockTotals, units } from "../../assets/work-order-stock.js";
// Reserve only direct physical children. A stocked subassembly is one input
// with its own build history. Its internals were issued on its own job.
import { revisionLetter } from "../../assets/project-presentation.js";
import { matchStock } from "../../assets/inventory-client.js";
import { freezeComposition } from "./release-composition.js";
import { decode, itemDetails, rows } from "./project-state.js";
import { changeMaterials, materialBin } from "./work-materials.js";

function fail(message) {
  throw Object.assign(Error(message), { status: 409 });
}

// A draft order follows the selected placement. Use the same revision and
// pin resolution as an engineering release, without creating a release or
// capturing documents, unrelated project records and instruction history.
async function draftDesign(db, project, occurrence) {
  const children = await rows(
    db,
    `SELECT o.*, i.id AS definition, i.name, i.short_name, i.part_number,
        i.kind,i.is_tool,i.is_assembly,i.source,i.fields,i.revision_level,s.product_id
      FROM engine_occurrences o JOIN engine_items i
        ON i.project_id=o.project_id AND i.id=o.item_id
      LEFT JOIN engine_selections s ON s.project_id=i.project_id AND s.id=i.id
      WHERE o.project_id=? AND o.parent_id=?
        AND (CASE WHEN ? IS NULL THEN o.removed_at IS NULL ELSE o.archive_group_id=? END)
      ORDER BY o.sort_order,o.id`,
    project.id,
    occurrence.id,
    occurrence.archive_group_id ?? null,
    occurrence.archive_group_id ?? null,
  );
  const snapshot = { occurrence, composition: [], parts: [] };
  for (const child of children) {
    const item = {
      ...itemDetails(decode(child)),
      id: child.definition,
      revision_level: child.revision_level,
    };
    snapshot.composition.push({ ...child, item, path: [occurrence, child] });
    snapshot.parts.push({
      item,
      references: { productId: child.product_id || "" },
    });
  }
  const dependencies = await freezeComposition(db, project, snapshot);
  return { projectId: project.id, snapshot, dependencies };
}

async function componentSources(db, design) {
  const { snapshot, dependencies, projectId } = design;
  const direct = (snapshot.composition || []).filter(
    (row) => row.parent_id === snapshot.occurrence.id,
  );
  const links = new Map(
    (dependencies || []).map((dep) => [dep.occurrenceId, dep]),
  );
  const selections = new Set();
  const result = [];
  for (const row of direct) {
    const dep = links.get(row.id);
    const part =
      snapshot.parts?.find((p) => p.occurrence?.id === row.id) ||
      snapshot.parts?.find(
        (p) =>
          p.item.id === row.item.id &&
          p.item.revision_level === row.item.revision_level,
      );
    if (
      !part ||
      !dep ||
      dep.parentId !== snapshot.occurrence.id ||
      dep.level !== part.item.revision_level
    )
      fail(
        "A component is missing from the saved BOM. Review and release the assembly again.",
      );
    if (part.item.kind !== "part" || part.item.is_tool || dep.quantity === 0)
      continue;
    if (part.references.selection) selections.add(part.references.selection);
    result.push({ part, dep });
  }
  // Resolve frozen Workshop products by snapshot ID, never by the current
  // selection. A working revision can choose a different supplier product.
  const products = new Map();
  if (selections.size) {
    const records = await rows(
      db,
      `SELECT id,json_extract(snapshot,'$.product_id') AS productId
       FROM engine_snapshot_values WHERE project_id=? AND kind='selection'
        AND id IN (SELECT value FROM json_each(?))`,
      projectId,
      JSON.stringify([...selections]),
    );
    for (const row of records) products.set(row.id, row.productId || "");
    if (products.size !== selections.size)
      fail("A saved component selection is unavailable.");
  }
  return result.map(({ part, dep }) => ({
    item: part.item,
    dep,
    productId:
      products.get(part.references.selection) ||
      part.references.productId ||
      "",
  }));
}

export async function assemblyForRelease(
  db,
  project,
  occurrence,
  design,
  state,
  team,
  quantity,
) {
  if (team.features?.inventory === false)
    fail("Turn on Inventory in Website settings before releasing an assembly.");
  if (
    !Number.isInteger(quantity) ||
    occurrence.unit.trim().toLowerCase() !== "pcs"
  )
    fail("Release a whole number of finished assemblies in pcs.");
  const bom = design.release || (await draftDesign(db, project, occurrence));
  const sources = await componentSources(db, bom);
  const inputs = new Map();
  for (const { item, dep, productId } of sources) {
    const { projectId } = bom;
    const partId = state.partAliases?.[projectId + "/" + item.id];
    if (!partId)
      fail(
        "Review the inventory link for " +
          item.part_number +
          " before starting work.",
      );
    const stock = matchStock(state, {
      projectId,
      itemId: item.id,
      partId,
      productId,
      unit: dep.unit,
    });
    if (!stock)
      fail(
        "Start tracking " +
          item.part_number +
          " in " +
          dep.unit +
          " before releasing the assembly.",
      );
    const existing = inputs.get(stock.id);
    const releaseId = dep.releaseId || "";
    if (
      existing &&
      (existing.partId !== partId ||
        existing.level !== dep.level ||
        existing.releaseId !== releaseId)
    )
      fail(
        "The BOM uses different parts or revisions with the same stock. Review " +
          item.part_number +
          ".",
      );
    // Multiply in four-decimal stock units. Reject inexact amounts rather
    // than rounding a fractional piece or silently dropping a requirement.
    const amount = Math.round(dep.quantity * 10000);
    const total = amount + Math.round((existing?.perAssembly || 0) * 10000);
    if (
      !(amount > 0) ||
      amount / 10000 !== dep.quantity ||
      total * quantity > 1e13 ||
      (stock.unit.trim().toLowerCase() === "pcs" && amount % 10000)
    )
      fail("Review the BOM quantity for " + item.part_number + ".");
    inputs.set(stock.id, {
      stockId: stock.id,
      partId,
      partNumber: item.part_number,
      partName: item.name,
      revision: revisionLetter(dep.level),
      level: dep.level,
      releaseId,
      isAssembly: !!item.is_assembly,
      unit: stock.unit,
      perAssembly: total / 10000,
      required: (total * quantity) / 10000,
    });
  }
  if (!inputs.size)
    fail("Add physical components to the assembly BOM before releasing work.");
  // Freeze only the actual build identity alongside its consumed components.
  // A later edit to the master's alternatives must not rewrite a traveler.
  const build = design.item.fields?.assemblyBuild;
  return {
    components: [...inputs.values()],
    ...(build && {
      build: {
        masterNumber: build.masterNumber,
        buildId: build.buildId,
        name: build.name,
      },
    }),
  };
}

// The inventory transaction discards the entire candidate if any component
// is short. Repeat the availability checks on every replenishment lot.
export function reserveAssembly(state, order, team, now) {
  const { revisionStock } = buildStockTotals(state);
  for (const component of order.assembly.components) {
    const { stockId, required } = component;
    const item = state.items.find((row) => row.id === stockId);
    const bin = materialBin(state, item, required);
    if (eligibleStock(revisionStock.get(stockId), component) < units(required))
      fail(
        "Waiting for " +
          required +
          " " +
          item.unit +
          " of " +
          item.name +
          " at the required component revision " +
          component.revision +
          ".",
      );
    changeMaterials(
      state,
      { kind: "reserve", workOrderId: order.id, stockId, quantity: required },
      team,
      now,
    );
    Object.assign(order.materials.at(-1), {
      name: item.name,
      location: bin.location,
    });
  }
}
