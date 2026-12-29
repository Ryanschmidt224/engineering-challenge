import { forecast } from "../../assets/quote-model.js";
import { priceQuote } from "../../assets/sales-model.js";
import { inventoryPosition } from "../../assets/work-order-stock.js";
import { salesDefaults, includeComponentCosts } from "./sales-cost.js";
import { changeCustomerOrder } from "./customer-orders.js";
import { changeInvoice, closeSale } from "./sales-invoices.js";
import { reserveAssembly } from "./assembly-bom.js";
import { advanceReleasedWork } from "./work-orders.js";

// A guided order exercises the live ledger rules without spending real stock,
// invoice numbers or worker time. Deliberately accept no bindings, saved
// records, command payloads or session identity. Every replay starts empty.
export function exampleOrder(run) {
  const split = run === "split",
    reject = run === "reject";
  const now = new Date().toISOString(),
    operator = { id: "assembler", name: "Shop lead" };
  const team = { actorName: operator.name, people: [operator] };
  const items = [
    "Drill guide",
    "Ground base",
    "Guide bushing",
    "Retaining cap",
  ].map((name, i) => ({
    name,
    sku: "DG10" + i,
    id: "DG10" + i,
    partId: "DG10" + i,
    unit: "pcs",
    unitCents: i * 500,
    location: i ? "Bin " + i : "Finished goods",
    onHand: i ? 6 : split ? 1 : 0,
  }));
  const [guide, ...parts] = items;
  const state = {
    items,
    customerOrders: [],
    orders: [],
    plannedOrders: [],
    workOrders: [],
    quotes: [],
    invoices: [],
    movements: [],
  };
  const operations = [
    [
      "Assemble",
      2,
      "Clean the base. Seat the guide bushing flush and install the retaining cap.",
    ],
    [
      "Final inspection",
      1,
      "Check alignment and slide the inspection pin through the bushing. Record one serial number for each passing guide.",
    ],
  ].map(([title, standard, instruction], i) => ({
    id: "step" + i,
    title,
    instruction,
    source: "in-house",
    assignee: operator.name,
    assigneeId: operator.id,
    labor: 15,
    timing: { standard },
  }));
  const tree = {
    key: guide.id,
    unit: "pcs",
    assembly: true,
    available: guide.onHand,
    operations,
    children: parts.map((p) => ({
      per: 1,
      item: {
        key: p.id,
        sku: p.sku,
        available: p.onHand,
        unit: p.unit,
        purchase: true,
        leadDays: 4,
        children: [],
      },
    })),
    costDefaults: salesDefaults({ rate: 85, operations }, guide),
  };
  includeComponentCosts(tree, items);
  const quantity = 3;
  const forecasted = forecast(tree, quantity, "standard", now.slice(0, 10));
  const line = {
    kind: "stock",
    lineNo: 1,
    stockId: guide.id,
    unit: guide.unit,
    sku: guide.sku,
    description: guide.name,
    quantity,
    fixedCents: 12500,
    ...tree.costDefaults,
  };
  const pricing = priceQuote(line);
  Object.assign(line, {
    unitCents: pricing.unitCents,
    totalCents: pricing.totalCents,
  });
  const quote = {
    id: "example",
    number: "Q-1001",
    customer: "Example customer",
    stage: "sent",
    lines: [line],
  };
  state.quotes.push(quote);
  const stages = [];
  function capture(title, detail) {
    const stock = items.map((item) => {
      const { reserved, available } = inventoryPosition(state, item);
      return {
        sku: item.sku,
        name: item.name,
        onHand: item.onHand,
        reserved,
        available,
      };
    });
    const invoices = state.invoices.map(
      ({ number, stage, totalCents, quantity }) => ({
        number,
        stage,
        totalCents,
        quantity,
      }),
    );
    const order = state.customerOrders[0];
    stages.push({
      title,
      detail,
      stock,
      invoices,
      shipped: order?.fulfilled || 0,
      jobs: state.workOrders.map((j) => ({
        number: j.number,
        quantity: j.quantity,
        good: j.good,
        serials: j.trace?.serials,
        lots: j.materialHistory
          ?.filter((row) => row.kind === "consume")
          .map((row) => row.lot),
        completed: j.operations.filter(
          (op) => op.progress?.stage === "completed",
        ).length,
      })),
    });
  }
  capture(
    "Quote",
    "Q-1001 · Rev A · Three drill guides at $125 each. " +
      (split ? "One can ship from stock." : "All three need assembly."),
  );
  quote.stage = "accepted";
  const { customerOrderId } = changeCustomerOrder(
    state,
    {
      action: "recordCustomerOrder",
      source: "customer",
      name: quote.customer,
      reference: "EXAMPLE-325",
      stockId: guide.id,
      quantity,
      dueDate: forecasted.date,
    },
    team,
    now,
    { quoteId: quote.id, line },
  );
  line.customerOrderId = customerOrderId;
  const order = state.customerOrders[0];
  Object.assign(order, { quoteId: quote.id, quoteLineNo: 1 });
  capture(
    "Customer order",
    "The customer accepted Q-1001. Confirming PO EXAMPLE-325 opened " +
      order.salesNumber +
      " for three guides.",
  );
  function ship(count) {
    changeCustomerOrder(
      state,
      { action: "fulfillCustomerOrder", customerOrderId, quantity: count },
      team,
      now,
    );
    const bill = state.invoices.at(-1);
    capture(
      "Ship " + count,
      "Shipped " +
        count +
        " from finished goods. " +
        bill.number +
        " covers this delivery only.",
    );
  }
  function build(count, good) {
    const index = state.workOrders.length;
    const job = {
      id: "job" + index,
      stockId: guide.id,
      partId: guide.id,
      unit: guide.unit,
      customerOrderId,
      number: "WO-" + (1001 + index),
      quantity: count,
      operations: structuredClone(operations),
      assembly: {
        components: parts.map((p) => ({
          stockId: p.id,
          required: count,
          partNumber: p.sku,
          perAssembly: 1,
        })),
      },
    };
    state.workOrders.push(job);
    reserveAssembly(state, job, team, now);
    capture(
      index ? "Replacement" : "Work order",
      job.number +
        " · " +
        count +
        " of each component reserved. The parts are still in their bins.",
    );
    const [assemble, inspect] = job.operations;
    advanceReleasedWork(
      state,
      job,
      assemble,
      {
        transition: "issue",
        inputs: parts.map((p, i) => ({
          stockId: p.id,
          lot: "LOT-" + (index + 1) + "-" + (i + 1),
        })),
      },
      team,
      now,
    );
    capture(
      "Issue parts",
      "The operator recorded the three component lots. The issued parts have left stock.",
    );
    advanceReleasedWork(
      state,
      job,
      assemble,
      { transition: "complete" },
      team,
      now,
    );
    capture(
      "Assemble",
      "Assembly complete. Finished stock stays unchanged until final inspection.",
    );
    const serials = Array.from(
      { length: good },
      (_, i) => "DG-" + (index ? "B" : "A") + "-" + (i + 1),
    );
    advanceReleasedWork(
      state,
      job,
      inspect,
      {
        transition: "complete",
        good,
        trace: { serials, inspection: "pass", test: "pass" },
      },
      team,
      now,
    );
    capture(
      "Inspect",
      good +
        " passed inspection and functional testing." +
        (count > good
          ? " One failed. It consumed parts and earned no stock credit."
          : " All accepted guides are reserved for SO-1."),
    );
    ship(good);
  }
  if (split) ship(1);
  build(split ? 2 : 3, reject ? 2 : split ? 2 : 3);
  if (reject) build(1, 1);
  for (const i of state.invoices)
    for (const action of ["issueInvoice", "payInvoice"])
      changeInvoice(state, { action, invoiceId: i.id }, operator.name, now);
  closeSale(
    state,
    { customerOrderId, actualCostCents: reject ? 29000 : 21750 },
    operator.name,
    now,
  );
  capture(
    "Close sale",
    "All three guides shipped. " +
      state.invoices.map((i) => i.number).join(" and ") +
      " paid. The order is closed.",
  );
  return {
    stages,
    operations,
    pricing,
    days: forecasted.days,
    quantity,
    parts,
  };
}
