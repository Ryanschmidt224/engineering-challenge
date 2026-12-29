import {
  eligibleStock,
  matchesRelease,
  scale,
} from "../../assets/revision-stock.js";
import { requireConcreteAssembly } from "./assembly-routing.js";
// Only the owner can request this projection. A quote is a simulation. It
// must never run the command path which reserves stock and generates drafts.
import { itemContext, ownedProject, rows, uuid } from "./project-state.js";
import { productionDesign, productionRef } from "./inventory-parts.js";
import { assemblyForRelease } from "./assembly-bom.js";
import { workspaceFeatures } from "./workspace-features.js";
import { matchStock } from "../../assets/inventory-client.js";
import {
  inventoryPosition,
  buildStockTotals,
  closed,
} from "../../assets/work-order-stock.js";
import {
  progressDemand,
  progressSnapshot,
  sharePurchasedInputs,
} from "./order-progress.js";
import { salesDefaults, includeComponentCosts } from "./sales-cost.js";
import { revisionLetter } from "../../assets/project-presentation.js";
import { quoteImpacts } from "./quote-impact.js";

function reject(message, status = 409) {
  throw Object.assign(Error(message), { status });
}
const active = (j) =>
  !closed(j) && !(j.recordType === "plannedWorkOrder" && j.releasedAt);
const openPO = (order) => ["ordered", "partial"].includes(order.status);
function operations(plan, orders, job) {
  return (plan?.operations || []).map((op, i) => {
    const {
      id,
      title,
      source,
      assignee,
      vendor,
      department,
      setup,
      labor,
      machine,
      timing,
      priority,
    } = op;
    const po =
      job &&
      orders.find(
        (o) =>
          openPO(o) &&
          o.lines.some(
            (l) =>
              l.workOrderId === job.id &&
              l.opId === id &&
              l.quantity > l.received,
          ),
      );
    return {
      id,
      title,
      source,
      assignee,
      vendor,
      department,
      setup,
      labor,
      machine,
      timing,
      // An estimate cannot promote a step that has already started.
      priority:
        priority ??
        (job && (op.progress || op.workStatus === "In progress")
          ? job.priority || "standard"
          : undefined),
      index: i + 1,
      ...(job && {
        stage: op.progress?.stage,
        workStatus: op.workStatus,
        hold: !!(op.awaitingApproval || op.reviewHold),
      }),
      ...(po && {
        purchase: po.number,
        purchaseId: po.id,
        expected: po.expectedDate || "",
      }),
    };
  });
}
function jobProjection(job, state) {
  return {
    id: job.id,
    number: job.number,
    quantity: job.quantity,
    priority: job.priority,
    hold: !!(job.reviewHold || job.revisionHold?.blocked),
    missing: job.materials?.some(
      (m) => m.required - (m.consumed || 0) - (m.reserved || 0) > 0.00001,
    ),
    operations: operations(job, state.orders, job),
  };
}
function supply(state, totals, stock, subject, features, demand, expected) {
  if (!stock || !features.inventory)
    return { available: 0, receipts: [], untracked: true };
  const position = inventoryPosition(state, stock, totals);
  const receipts = [];
  for (const order of features.purchasing ? state.orders : []) {
    if (!openPO(order)) continue;
    for (const line of order.lines)
      if (
        line.stockId === stock.id &&
        !line.service &&
        !line.workOrderId &&
        !line.batchId &&
        !line.opId &&
        line.quantity > line.received
      )
        receipts.push({
          number: order.number,
          purchaseId: order.id,
          quantity: line.quantity - line.received,
          expected: order.expectedDate || "",
        });
  }
  for (const j of state.workOrders)
    if (
      j.stockId === stock.id &&
      (!expected || matchesRelease(expected, j)) &&
      active(j) &&
      j.id !== subject?.id &&
      !demand?.work.has(j)
    )
      receipts.push(jobProjection(j, state));
  // Never subtract the allocated portion of a customer order twice. Only
  // outstanding hard demand has priority over an uncommitted new quote.
  const customerGap = Math.max(
    0,
    position.customerDemand - position.customerReserved,
  );
  const held = state.workOrders
    .filter((j) => active(j) && j !== subject && !demand?.work.has(j))
    .flatMap((j) => j.materials || [])
    .filter((m) => m.stockId === stock.id)
    .reduce(
      (n, m) =>
        n + Math.max(0, m.required - (m.consumed || 0) - (m.reserved || 0)),
      0,
    );
  // A sale may be covered by multiple planned batches. Pool their own soft
  // claims, preserving claims belonging to orders ahead of these batches.
  const account = demand?.planClaims.get(stock.id);
  const assigned =
    account?.held ?? totals.planAllocations.get(subject?.id)?.get(stock.id);
  // The active plan can use its own allocation but cannot take stock from
  // another plan ahead of it in the queue. A new customer quote can.
  const pool = (
    assigned === undefined ? totals.revisionStock : totals.softStock
  )?.get(stock.id);
  const eligible = expected ? eligibleStock(pool, expected) / scale : Infinity;
  const incompatible = Math.max(
    0,
    position.available -
      (expected
        ? eligibleStock(totals.revisionStock.get(stock.id), expected) / scale
        : Infinity),
  );
  const free =
    assigned === undefined
      ? Math.min(position.available, eligible)
      : Math.min(position.unallocated, eligible) + assigned;
  // Earlier plans also have first claim on inbound stock. Only their
  // uncovered balance is still waiting, as soft holds already reduced free.
  let ahead = 0;
  if (assigned !== undefined) {
    for (const [id, claims] of totals.planAllocations) {
      if (id === (account?.first || subject?.id)) break;
      if (!claims.has(stock.id)) continue;
      const plan = state.plannedOrders.find((j) => j.id === id);
      const need = plan.materials
        .filter((m) => m.stockId === stock.id)
        .reduce((n, m) => n + m.required, 0);
      ahead += Math.max(0, need - claims.get(stock.id));
    }
  }
  const net = free - (stock.committed || 0) - customerGap - held - ahead;
  return {
    stockId: stock.id,
    onHand: stock.onHand,
    reserved: position.reserved,
    ...(incompatible > 0 && { incompatible }),
    ...(position.qualityHeld && { qualityHeld: position.qualityHeld }),
    soft: position.softReserved || 0,
    available: Math.max(0, net),
    backlog: Math.max(0, -net),
    receipts,
    leadDays: stock.leadDays,
    minOrderQty: stock.minOrderQty,
    orderMultiple: stock.orderMultiple,
    ...(features.automation &&
      stock.made &&
      stock.reorderQty && {
        reorderQty: stock.reorderQty,
        minStock: stock.minStock,
        targetStock: stock.targetStock,
      }),
  };
}
export async function quoteSnapshot(
  db,
  identity,
  state,
  params,
  guards,
  context = {},
) {
  // Multiple lines reviewed in one transaction share the same inventory
  // snapshot and revision guards. Never reuse this cache across requests.
  const owner = identity.ownerId,
    features = (context.features ??= await workspaceFeatures(db));
  if (!features.production) reject("Turn on production to estimate lead time.");
  const totals = (context.totals ??= buildStockTotals(state)),
    revisions = guards || new Map(),
    projects = (context.projects ??= new Map());
  const demand = params.has("customerOrder")
    ? progressDemand(state, totals, params.get("customerOrder"))
    : null;
  const subjectId = params.get("job") || params.get("plan");
  const subject =
    subjectId &&
    (params.has("job") ? state.workOrders : state.plannedOrders).find(
      (j) => j.id === subjectId && active(j),
    );
  if (subjectId && !subject) reject("Choose an open or planned job.", 404);
  const stockId =
    demand?.order.stockId ||
    subject?.stockId ||
    subject?.outputSourceId ||
    params.get("stock");
  const stockById = (id) => state.items.find((s) => s.id === id && !s.archived);
  if (stockId && (!stockById(stockId) || !features.inventory))
    reject("Choose active inventory.", 404);
  const projectFor = async (id) => {
    if (!projects.has(id)) {
      const project = await ownedProject(db, id, owner);
      // A sales command may have read a pinned design before reaching this
      // project. Never overwrite an earlier revision guard with a newer one.
      if (revisions.has(id) && revisions.get(id) !== project.revision)
        reject("The project changed. Refresh before quoting.");
      revisions.set(id, project.revision);
      projects.set(id, project);
    }
    return projects.get(id);
  };
  let count = 0;
  const catalog = new Map();
  async function describe(ref, stock, path = [], requiredRelease, batch) {
    if (++count > 500 || path.length >= 30)
      reject("Review this large assembly in smaller subassemblies.");
    const { projectId, itemId, occurrenceId } = ref;
    const key = stock?.id || [projectId, itemId, occurrenceId || ""].join("/");
    if (path.includes(key))
      reject("Check the bill of materials for a circular requirement.");
    const main = !path.length && (batch || subject);
    const data = {
      key,
      partId: stock?.partId || ref.partId,
      sku: stock?.sku || ref.partNumber,
      name: stock?.name || ref.name,
      unit: stock?.unit || ref.unit || "pcs",
      children: [],
      ...supply(
        state,
        totals,
        stock,
        subject,
        features,
        demand,
        requiredRelease ? { releaseId: requiredRelease } : undefined,
      ),
    };
    if (!main && catalog.has(key)) {
      const prior = catalog.get(key);
      if (requiredRelease && prior.releaseId !== requiredRelease)
        throw Object.assign(
          Error("Component revision conflict. Check the assembly releases."),
          { status: 422 },
        );
      return prior;
    }
    if (!path.length && stock && !main && !demand) {
      data.costDefaults = salesDefaults(undefined, stock);
      data.partRevision = "";
    }
    if (
      !main &&
      stock &&
      ((stock.purchased && (path.length || !itemId || !projectId)) ||
        (!projectId && !stock.made))
    ) {
      data.purchase = true;
      return data;
    }
    async function add(child, inventory, per, releaseId) {
      if (!(per > 0)) return;
      const childInfo = await describe(
        child,
        inventory,
        [...path, key],
        releaseId,
      );
      data.children.push({ per, item: childInfo });
    }
    async function stockChild(id, per, releaseId) {
      const s = stockById(id);
      if (!s) {
        data.problem = "A component has no active stock record.";
        return;
      }
      await add(
        { ...s, occurrenceId: s.productionOccurrenceId },
        s,
        per,
        releaseId,
      );
    }
    // Released jobs keep their own process. Work already issued or reserved
    // belongs to this job. Quoting its balance must not buy those inputs again.
    if (main) {
      Object.assign(data, {
        job: main.id,
        planned: main.recordType === "plannedWorkOrder",
        assembly: !!main.assembly,
        number: main.number,
        qty: main.quantity,
        priority: main.priority,
        dueDate: main.dueDate,
        targetDate: main.targetDate,
        sku: main.partNumber || data.sku,
        name: main.partName || data.name,
        unit: main.unit || data.unit,
        operations: operations(main, state.orders, main),
      });
      if (main.reviewHold || main.revisionHold?.blocked)
        data.problem = "Revision review required.";
      for (const m of main.materials || []) {
        const remaining = m.required - (m.consumed || 0);
        if (remaining <= 0) continue;
        if (m.reserved >= remaining) {
          const s = stockById(m.stockId);
          data.children.push({
            per: remaining / main.quantity,
            item: {
              key: "reserved-" + main.id + "-" + m.stockId,
              sku: s?.sku,
              name: s?.name || m.name,
              unit: m.unit,
              available: remaining,
              held: true,
              children: [],
            },
          });
        } else
          await stockChild(
            m.stockId,
            (remaining - (m.reserved || 0)) / main.quantity,
            m.releaseId ||
              main.assembly?.components.find((c) => c.stockId === m.stockId)
                ?.releaseId,
          );
      }
      if (data.operations.length) return data;
    }
    if (!projectId || !itemId) {
      data.problem = "Link the part to a manufacturing setup.";
      return data;
    }
    const project = await projectFor(projectId);
    if (main?.sourceRevision && main.sourceRevision !== project.revision)
      data.problem =
        "This plan predates the current setup. Check the changes and replan.";
    const cached = ref.definition;
    const { item, occurrence } =
      cached ||
      (await itemContext(db, projectId, itemId, {
        occurrenceId,
        requireOccurrence: !occurrenceId && !ref.fromParts,
      }));
    if (item.kind !== "part" || item.is_tool)
      reject("Choose a physical part.", 400);
    requireConcreteAssembly(item, item.master);
    const link = projectId + "/" + itemId;
    const companyId = state.partAliases?.[link] || ref.partId;
    const unit = occurrence.unit || "pcs";
    if (!stock && !main) {
      const matched = matchStock(state, {
        projectId,
        itemId,
        partId: companyId,
        unit,
        productId: ref.productId,
      });
      if (matched) return describe(ref, matched, path, requiredRelease);
    }
    Object.assign(data, {
      partId: companyId,
      unit,
      sku: item.part_number,
      name: item.name,
      assembly: !!item.is_assembly,
      partRevision: revisionLetter(item.revision_level),
    });
    if (stock?.purchased || item.fields?.supply === "purchased" || ref.bought) {
      data.purchase = true;
      return data;
    }
    let design;
    try {
      // Draft-only children can be read together. Managed and pinned parts
      // must pass the same revision and approval checks as an actual order.
      design = ref.unmanaged
        ? { item }
        : await productionDesign(db, project, item, revisions, {});
      // Existing stock may still satisfy the frozen BOM. Never count a
      // different revision or use its current route to promise a replacement.
      data.releaseId = requiredRelease || design.release?.releaseId;
      if (!main && stock && !requiredRelease)
        Object.assign(
          data,
          supply(state, totals, stock, subject, features, demand, data),
        );
      if (requiredRelease && design.release?.releaseId !== requiredRelease) {
        // A spare sold on another quote line can use the latest release.
        // Its remaining units and future receipts cannot cover this older BOM.
        data.key = key + "@" + requiredRelease;
        const pool = totals.revisionStock.get(stock?.id);
        const proven = pool
          ? (eligibleStock(pool, data) - pool.outside) / scale
          : 0;
        if (data.available > proven) {
          data.incompatible =
            (data.incompatible || 0) + data.available - proven;
          data.available = proven;
        }
        data.receipts = data.receipts.filter((r) => r.id);
        reject("Review the saved component revision.");
      }
      const plan =
        design.release?.manufacturing || design.item.fields?.manufacturing;
      data.operations = operations(plan, state.orders);
      data.partRevision = revisionLetter(
        design.release?.level ?? item.revision_level,
      );
      if (!path.length && stock && !main && !demand)
        data.costDefaults = salesDefaults(plan, stock);
      if (design.release?.operations?.some((op) => !op.approvedAt))
        data.problem = "Review the released operation instructions.";
      data.priority = main?.priority || plan?.priority;
      if (
        main &&
        main.releaseId &&
        main.releaseId !== design.release?.releaseId
      )
        data.problem = "Review the new revision before releasing this plan.";
      if (!main && item.is_assembly) {
        if (design.release) {
          const bom = await assemblyForRelease(
            db,
            project,
            occurrence,
            design,
            state,
            { features },
            1,
          );
          for (const component of bom.components)
            await stockChild(
              component.stockId,
              component.perAssembly,
              component.releaseId,
            );
        } else {
          const children = await rows(
            db,
            `SELECT o.id AS oid,o.quantity,o.unit,i.id,i.name,i.part_number,i.is_assembly,i.kind,i.revision_level,
         json_extract(i.fields,'$.manufacturing') AS route,json_extract(i.fields,'$.supply') AS source,
         json_type(i.fields,'$.assemblyConfig') AS master,
         s.id AS selection,s.product_id AS productId,k.part_id AS partId,
         EXISTS(SELECT 1 FROM engine_item_links l WHERE l.project_id=i.project_id AND l.item_id=i.id) OR
         EXISTS(SELECT 1 FROM engine_events e WHERE e.project_id=i.project_id AND e.item_id=i.id AND e.type IN ('part_released','part_release_imported')) AS managed
         FROM engine_occurrences o JOIN engine_items i ON i.project_id=o.project_id AND i.id=o.item_id
         JOIN engine_part_keys k ON k.project_id=i.project_id AND k.item_id=i.id AND k.owner_id=?
         LEFT JOIN engine_selections s ON s.project_id=i.project_id AND s.id=i.id
         WHERE o.project_id=? AND o.parent_id=? AND o.removed_at IS NULL AND o.quantity>0 AND i.kind='part' AND i.is_tool=0 ORDER BY o.sort_order,o.id`,
            owner,
            projectId,
            occurrence.id,
          );
          for (const c of children) {
            const child = {
              projectId,
              itemId: c.id,
              partId: c.partId,
              occurrenceId: c.oid,
              productId: c.productId,
              unit: c.unit,
              bought: c.source === "purchased" || (!c.source && !!c.selection),
              unmanaged: !c.managed,
            };
            if (!c.managed)
              child.definition = {
                item: {
                  ...c,
                  fields: {
                    manufacturing: c.route ? JSON.parse(c.route) : null,
                  },
                },
                occurrence: { id: c.oid, unit: c.unit },
              };
            await add(child, matchStock(state, child), c.quantity);
          }
        }
        if (!data.children.length)
          data.problem = "No assembly inputs found. Check the BOM.";
      } else if (stock && !main) {
        const input = state.reorderMaterials.find(
          (m) => m.stockId === stock.id,
        );
        if (input?.materialStockId)
          await stockChild(input.materialStockId, input.perPiece);
      }
    } catch (e) {
      if (![400, 404, 409].includes(e.status)) throw e;
      data.problem = e.message;
    }
    if (!main) catalog.set(key, data);
    return data;
  }
  const stock = stockById(stockId);
  if (demand) {
    const snapshot = await progressSnapshot(
      demand,
      stock,
      describe,
      state.revision,
      stockById,
    );
    await sharePurchasedInputs(
      db,
      owner,
      state,
      context,
      snapshot.tree,
      demand,
    );
    return snapshot;
  }
  const source =
    subject ||
    stock ||
    (await productionRef(db, owner, {
      projectId: params.get("project") || undefined,
      itemId: params.get("item") || undefined,
      occurrenceId: params.get("occurrence") || undefined,
      partId: params.get("partId") || undefined,
    }));
  if (!stock && !subject && ![source.projectId, source.itemId].every(uuid))
    reject("Choose a saved part.", 400);
  const tree = await describe(
    {
      ...source,
      occurrenceId: source.occurrenceId || source.productionOccurrenceId,
    },
    stock,
  );
  // Some project parts have no part number. The owner review and the
  // saved offer must display and verify the same fallback stock identity.
  if (stock && !subject) {
    tree.sku ||= stock.sku || "";
    tree.name ||= stock.name;
    includeComponentCosts(tree, state.items);
  }
  if (!subject) await sharePurchasedInputs(db, owner, state, context, tree);
  if (guards) return { tree, revision: state.revision };
  const impact = await quoteImpacts(db, owner, state, tree, subject);
  return { tree, impact, revision: state.revision };
}
