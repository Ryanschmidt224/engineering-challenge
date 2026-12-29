import {
  customerCoverage,
  orderStockLines,
} from "../../assets/order-schedule.js";
import { earlierMaterials } from "./project-demand.js";
import { finalOperation } from "../../assets/configured-sale.js";
import { units, scale } from "../../assets/work-order-stock.js";

const outstanding = (order, totals) =>
  units(order.quantity) -
  units(order.fulfilled) -
  units(order.cancelled) -
  units(totals.allocations.get(order.allocationKey ?? order.id));

// Separate existing commitments from additional demand. A quote is allowed
// to see only uncommitted supply. The customer here already owns a place in
// the queue, and its own reserved pieces and builds must count exactly once.
export function progressDemand(state, totals, orderId) {
  const order = state.customerOrders.find(
    (row) => row.id === orderId && row.source === "customer",
  );
  if (!order)
    throw Object.assign(Error("Customer order unavailable."), { status: 404 });
  const coverage = customerCoverage(state, totals.allocations);
  const sales = state.customerOrders.flatMap(orderStockLines);
  const jobs = [...state.workOrders, ...state.plannedOrders];
  // A configured sale has one promise and several independent stock queues.
  // Share the coverage pass across queues, including a plan's held materials.
  function forStock(order) {
    const reserved =
      totals.allocations.get(order.allocationKey ?? order.id) || 0;
    const gap = Math.max(0, outstanding(order, totals));
    const work = new Map(),
      claimed = new Map();
    let uncovered = gap;
    for (const job of jobs) {
      if (job.stockId !== order.stockId) continue;
      for (const claim of coverage.get(job.id) || []) {
        const id = claim.customerOrderId;
        claimed.set(id, (claimed.get(id) || 0) + units(claim.quantity));
        if (id === order.id) {
          work.set(job, claim.quantity);
          uncovered -= units(claim.quantity);
        }
      }
    }
    let prior = 0;
    for (const sale of sales) {
      if (
        sale.serviceOnly ||
        sale.stockId !== order.stockId ||
        sale.sequence >= order.sequence
      )
        continue;
      prior += Math.max(
        0,
        outstanding(sale, totals) - (claimed.get(sale.id) || 0),
      );
    }
    return {
      order,
      reserved,
      gap: gap / scale,
      work,
      uncovered: uncovered / scale,
      prior: prior / scale,
    };
  }
  const demand = forStock(order);
  const work = demand.work;
  if (order.configuration) {
    demand.parts = orderStockLines(order).map(forStock);
    for (const part of demand.parts)
      for (const [job, amount] of part.work) work.set(job, amount);
  }
  const own = new Set([...work.keys()].map((job) => job.id));
  const planClaims = new Map();
  for (const [id, claims] of totals.planAllocations) {
    if (!own.has(id)) continue;
    for (const [stockId, quantity] of claims) {
      const account = planClaims.get(stockId) || { first: id, held: 0 };
      account.held += quantity;
      planClaims.set(stockId, account);
    }
  }
  return { ...demand, planClaims, coverage };
}

// A pending assembly owns no physical reservation yet. Account for the
// earlier customer's components until a job or plan takes over its demand.
function earlierBuilds(state, totals, demand) {
  const coverage =
    demand?.coverage || customerCoverage(state, totals.allocations);
  const assigned = new Map();
  for (const job of [...state.workOrders, ...state.plannedOrders]) {
    for (const claim of coverage.get(job.id) || []) {
      const key = claim.customerOrderId + "/" + job.stockId;
      assigned.set(key, (assigned.get(key) || 0) + units(claim.quantity));
    }
  }
  const requests = new Map();
  for (const sale of state.customerOrders) {
    if (
      sale.source !== "customer" ||
      (demand && sale.sequence >= demand.order.sequence)
    )
      continue;
    for (const line of orderStockLines(sale)) {
      const need =
        outstanding(line, totals) -
        (assigned.get(line.id + "/" + line.stockId) || 0);
      if (need > 0)
        requests.set(line.stockId, (requests.get(line.stockId) || 0) + need);
    }
  }
  return requests;
}

export async function sharePurchasedInputs(
  db,
  owner,
  state,
  context,
  tree,
  demand,
) {
  if (!state.customerOrders?.length) return;
  const included = new Set(),
    bought = new Set(),
    visited = new Set();
  function visit(item) {
    if (visited.has(item)) return;
    visited.add(item);
    if (item.purchase && item.stockId) bought.add(item);
    else if (item.stockId) included.add(item.stockId);
    for (const child of item.children) visit(child.item);
  }
  if (demand) {
    for (const { item } of tree.children)
      if (item.uncovered && !item.purchase) visit(item);
  } else if (!tree.purchase) visit(tree);
  if (!bought.size) return;
  const requests = (context.earlierBuilds ??= earlierBuilds(
    state,
    context.totals,
    demand,
  ));
  if (!requests.size) return;
  const required = await earlierMaterials(
    db,
    owner,
    state,
    context,
    requests,
    included,
  );
  if (!required) return;
  const stock = new Map(state.items.map((item) => [item.id, item]));
  for (const item of bought) {
    const prior = required(stock.get(item.stockId));
    if (!prior) continue;
    const left = units(item.available) - prior;
    item.available = Math.max(0, left) / scale;
    if (left < 0) item.receipts = incoming(item.receipts, -left / scale);
  }
}

// Purchase receipts serve older unfilled orders first. Cutting the receipt
// quantities (instead of adding older demand to this order) keeps the new
// quantity to make or buy specific to this customer.
function incoming(receipts, prior) {
  let skip = units(prior);
  const result = [];
  for (const receipt of receipts
    .filter((r) => !r.id)
    .sort((a, b) =>
      (a.expected || "9999").localeCompare(b.expected || "9999"),
    )) {
    const left = units(receipt.quantity) - skip;
    skip = Math.max(0, -left);
    if (left > 0) result.push({ ...receipt, quantity: left / scale });
  }
  return result;
}

export async function progressSnapshot(
  demand,
  stock,
  describe,
  revision,
  stockById,
) {
  const { order, reserved, gap } = demand;
  // One synthetic parent lets the estimator aggregate shared inputs across
  // open batches and the remainder before applying minimums and pack sizes.
  // Its zero-time join represents all finished pieces being ready together.
  const tree = {
    key: "sale-" + order.id,
    sku: order.sku,
    name: order.description,
    priority: order.priority || "standard",
    dueDate: order.dueDate || "",
    unit: order.unit,
    reserved,
    gap,
    children: [],
    operations: [{ timing: { standard: 0, p1: 0, p2: 0, filler: 0 } }],
  };
  if (order.configuration) {
    const open = order.quantity - order.cancelled - order.fulfilled;
    // Reuse the offer's frozen final operation. Shipments reduce the number
    // of batches still to integrate without changing the customer's price.
    const tested = order.integration
      ? order.integration.accepted - order.fulfilled
      : 0;
    const remaining = Math.max(0, open - tested);
    tree.operations = [finalOperation(order.configuration, remaining)];
    if (!remaining && tested)
      tree.operations[0].title = "Integration and test passed";
    for (const component of demand.parts) {
      const { order: line, reserved: held } = component;
      const item = stockById(line.stockId);
      if (!item)
        throw Object.assign(
          Error("Restore the configured stock item to view progress."),
          { status: 409 },
        );
      if (held)
        tree.children.push({
          per: held,
          item: {
            key: "reserved-" + line.allocationKey,
            sku: line.sku,
            name: line.description,
            unit: line.unit,
            stockId: item.id,
            available: held,
            held: true,
            children: [],
          },
        });
      await includeShortage(tree, component, item, describe);
    }
    return { tree, revision };
  }
  if (order.serviceOnly) {
    // Standalone work has a quoted duration but no stock or routing. Show
    // one operation for the open service balance without a fake material.
    if (gap > 0)
      tree.children.push({
        per: gap,
        item: {
          key: "service-" + order.id,
          name: order.description,
          unit: order.unit,
          serviceOnly: true,
          untracked: true,
          children: [],
          operations: [
            {
              index: 1,
              title: order.description,
              priority: "standard",
              timing: { standard: order.leadDays },
            },
          ],
        },
      });
    return { tree, revision };
  }
  await includeShortage(tree, demand, stock, describe);
  return { tree, revision };
}

async function includeShortage(
  tree,
  { work, uncovered, prior, order },
  stock,
  describe,
) {
  for (const [job, covered] of work) {
    const data = await describe(job, stock, [], undefined, job);
    // A five-piece lot supplying one piece still runs for five. Its own
    // materials and remaining operations replace the current setup here.
    const { job: id, operations, children } = data;
    const item = {
      key: "batch-" + id,
      jobId: id,
      covered,
      number: job.number,
      planned: data.planned,
      stockId: stock.id,
      sku: data.sku,
      name: data.name,
      unit: data.unit,
      children,
      priority: job.priority || "standard",
      targetDate: job.targetDate,
      dueDate: job.dueDate,
      problem: data.problem,
      assembly: data.assembly,
      materials: (job.materials || []).map(
        ({ name, required, consumed, reserved, unit }) => ({
          name,
          required,
          consumed,
          reserved,
          unit,
        }),
      ),
      operations: operations.map((op) => ({
        ...op,
        priority: op.priority ?? job.priority ?? "standard",
      })),
    };
    tree.children.push({ item, per: job.quantity });
  }
  if (uncovered > 0) {
    const data = await describe(
      { ...stock, occurrenceId: stock.productionOccurrenceId },
      stock,
      [],
      order.releaseId,
    );
    const item = {
      ...data,
      available: 0,
      backlog: 0,
      // Only the prior quantity not covered by inbound purchases competes
      // for this assembly's inputs. Jobs and plans have their own claims.
      priorBuild: data.purchase
        ? 0
        : Math.max(
            0,
            units(prior) -
              data.receipts.reduce(
                (n, r) => n + (r.id ? 0 : units(r.quantity)),
                0,
              ),
          ) / scale,
      receipts: incoming(data.receipts, prior),
      uncovered: true,
    };
    tree.children.push({ item, per: uncovered });
  }
}
