import { configurationSnapshot } from "../../assets/configuration-model.js";
import {
  componentCost,
  salesTree,
  salesStockIds,
  sameComponents,
} from "../../assets/configured-sale.js";
// Build clean offer inputs on every save, including a revision cloned from
// a sent offer. Never inherit approvals, links or client-computed amounts.
import { quoteSnapshot } from "./quote.js";
import { forecastLines } from "../../assets/sales-forecast.js";
import { priorityLabels } from "../../assets/manufacturing/lead-time.js";
import { units, scale } from "../../assets/work-order-stock.js";
import { scheduleDate } from "./work-schedule.js";
import { resolveProductionStock } from "./inventory-source.js";
import { decorateWork } from "./work-holds.js";

function fail(message, status = 409) {
  throw Object.assign(Error(message), { status });
}

export function text(value, label, max, required = false) {
  if (
    typeof value !== "string" ||
    value.length > max ||
    (required && !value.trim()) ||
    /[\x00-\x1f\x7f]/.test(value)
  )
    fail("Enter a valid " + label + " up to " + max + " characters.", 400);
  return value.trim();
}
function amount(value, field, max = 999999) {
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    value > max ||
    Math.round(value * 100) / 100 !== value
  )
    fail(
      "Use 0 to " + max + " and at most two decimal places for " + field + ".",
      400,
    );
  return value;
}

function lineFields(state, input, lineNo) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    fail("Enter the quote line details.", 400);
  const kind = lineNo ? input.kind : "custom";
  if (!["custom", "stock", "service", "configured"].includes(kind))
    fail("Choose a valid line type.", 400);
  const service = kind === "service";
  if (
    input.requiresLine != null &&
    (!service ||
      !Number.isInteger(input.requiresLine) ||
      input.requiresLine < 1 ||
      input.requiresLine >= lineNo)
  )
    fail("Choose an earlier equipment line for this service.", 400);
  const configured = kind === "configured";
  let configuration;
  if (configured) {
    if (input.stockId)
      fail("A configured line draws stock from its selected components.", 400);
    const { id, revision, selection } = input.configuration || {};
    // Resolve prices, timing and allowed combinations from the owner's
    // ledger. No client-supplied BOM or computed amount is authoritative.
    try {
      configuration = configurationSnapshot(state, { id, revision, selection });
    } catch (e) {
      fail(e.message, 400);
    }
  }
  const item =
    service || configured
      ? null
      : state.items.find((i) => i.id === input.stockId && !i.archived);
  if (!service && !configured && !item)
    fail("Choose an active inventory item.");
  const unit = configured
    ? "pcs"
    : service
      ? text(input.unit, "service unit", 20, true)
      : item.unit;
  const { quantity, priority = "standard" } = input;
  if (
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    quantity > 1e6 ||
    units(quantity) / scale !== quantity ||
    (unit.normalize("NFKC").toLowerCase().trim() === "pcs" &&
      !Number.isInteger(quantity))
  )
    fail(
      "Enter a positive quantity up to 1,000,000. Use whole pieces or up to four decimal places for other units.",
      400,
    );
  if (typeof priority !== "string" || !Object.hasOwn(priorityLabels, priority))
    fail("Choose a quote priority.", 400);
  const pricing = {};
  if (kind !== "custom") {
    // A catalog price is a starting value. Freeze the negotiated selling
    // price at draft time even if the stock record is later repriced.
    const fixed =
      input.fixedCents === undefined
        ? (configuration?.unitCents ?? item?.sellCents)
        : input.fixedCents;
    if (!Number.isSafeInteger(fixed) || fixed < 0 || fixed > 999999999)
      fail("Enter a unit selling price up to $9,999,999.99.", 400);
    pricing.fixedCents = fixed;
  }
  if (service) {
    if (input.stockId)
      fail("Choose either tracked stock or a standalone service.", 400);
    if (
      !Number.isInteger(input.leadDays) ||
      input.leadDays < 0 ||
      input.leadDays > 3650
    )
      fail("Use 0 to 3,650 whole workdays for service lead time.", 400);
    pricing.description = text(
      input.description,
      "service description",
      180,
      true,
    );
    pricing.leadDays = input.leadDays;
    if (input.requiresLine) pricing.requiresLine = input.requiresLine;
  }
  return {
    ...(lineNo && {
      lineNo,
      kind,
      approval: "pending",
      group: text(input.group ?? "", "pricing group", 40),
    }),
    stockId: item?.id ?? "",
    quantity,
    unit,
    priority,
    requested: scheduleDate(input.requested, "requested ready date", false),
    ...(configured && { configuration }),
    material: configured
      ? componentCost(state, configuration)
      : amount(input.material ?? 0, "material"),
    setup: amount(input.setup ?? 0, "setup time"),
    cycle: amount(input.cycle ?? 0, "shop time"),
    service: amount(input.service ?? 0, "outside services"),
    rate: amount(input.rate ?? 0, "shop rate"),
    extra: amount(input.extra ?? 0, "other costs"),
    margin: amount(input.margin ?? 0, "gross margin", 90),
    ...pricing,
  };
}

export function draftFields(state, input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    fail("Enter the quote details.", 400);
  const { notes = "", lines } = input;
  if (
    typeof notes !== "string" ||
    notes.length > 2000 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(notes)
  )
    fail("Limit customer terms to 2,000 characters.", 400);
  if (
    lines !== undefined &&
    (!Array.isArray(lines) || !lines.length || lines.length > 30)
  )
    fail("Enter 1 to 30 quote lines.", 400);
  if (
    lines?.some(
      (row) =>
        row?.requiresLine && lines[row.requiresLine - 1]?.kind === "service",
    )
  )
    fail("Service work must depend on equipment.", 400);
  return {
    customer: text(input.customer, "customer name", 120, true),
    rfq: text(input.rfq ?? "", "customer RFQ", 80),
    notes: notes.trim(),
    valid: scheduleDate(input.valid, "offer expiration date"),
    ...(lines
      ? {
          requested: scheduleDate(
            input.requested,
            "requested ready date",
            false,
          ),
          lines: lines.map((row, i) => lineFields(state, row, i + 1)),
        }
      : lineFields(state, input)),
  };
}

// Quote projections annotate stock and jobs. Work on copies so a sales
// estimate cannot persist a hold or rewrite a routing. Read each distinct
// SKU once, then share stock and receipts across the selected lines.
export async function reviewLines(
  db,
  identity,
  state,
  lines,
  date,
  revisions,
  quoteId,
) {
  const trees = new Map();
  const ids = new Set(salesStockIds(lines));
  if (ids.size) {
    const projected = {
      ...state,
      items: state.items.map((i) => ({ ...i })),
      orders: structuredClone(state.orders),
      workOrders: structuredClone(state.workOrders),
      batches: structuredClone(state.batches),
    };
    await resolveProductionStock(db, identity.ownerId, projected);
    await decorateWork(db, identity.ownerId, projected);
    const context = {};
    for (const stock of ids) {
      const item = state.items.find((i) => i.id === stock && !i.archived);
      if (!item) fail("Restore the quoted stock item before proceeding.");
      const { tree } = await quoteSnapshot(
        db,
        identity,
        projected,
        new URLSearchParams({ stock }),
        revisions,
        context,
      );
      if (tree.unit !== item.unit) fail("Review this stock item and its unit.");
      trees.set(stock, tree);
    }
  }
  let plans;
  try {
    plans = forecastLines(
      lines,
      trees,
      date,
      false,
      quoteId ? state.customerOrders.filter((o) => o.quoteId === quoteId) : [],
    );
  } catch (error) {
    fail(error.message, error.status ?? 409);
  }
  return plans.map(({ result, price }, i) => {
    const line = lines[i];
    const tree = salesTree(line, trees);
    const { costCents, unitCents, totalCents } = price;
    return {
      ...(tree?.configured && { configuration: tree.configuration }),
      sku: tree?.sku || "",
      description: tree?.name || line.description,
      unit: tree?.unit || line.unit,
      partRevision: String(tree?.partRevision || ""),
      releaseId: tree?.releaseId || "",
      date,
      fees: result.fees,
      days: result.days,
      unpriced: result.unpriced,
      ready: result.date,
      fromStock: result.top.used,
      costCents,
      unitCents,
      totalCents,
    };
  });
}

export function priceDraft(draft, checks) {
  if (!draft.lines) return { ...draft, ...checks[0] };
  const lines = draft.lines.map((row, i) => ({ ...row, ...checks[i] }));
  const { date } = lines[0];
  const sum = (field) => lines.reduce((n, row) => n + row[field], 0);
  const costCents = sum("costCents"),
    totalCents = sum("totalCents");
  if (![costCents, totalCents].every(Number.isSafeInteger))
    fail("Split this quote into smaller totals.", 400);
  // A missing estimate on any line leaves the ship-together date open.
  const complete = lines.every((row) => row.ready);
  const ready = complete
    ? lines
        .map((row) => row.ready)
        .sort()
        .at(-1)
    : "";
  const days = complete ? Math.max(...lines.map((row) => row.days)) : null;
  return { ...draft, lines, date, ready, days, costCents, totalCents };
}

export function verifyDesign(line, check) {
  if (
    (line.configuration &&
      !sameComponents(line.configuration, check.configuration)) ||
    ["sku", "description", "partRevision", "releaseId", "unit"].some(
      (k) => line[k] !== check[k],
    )
  )
    fail(
      "The part or released design changed. Review a new quote before ordering.",
    );
}

export function verifySend(line, check) {
  verifyDesign(line, check);
  if (!check.ready || check.unpriced)
    fail("Confirm the lead time and any expedite fees before sending.");
  if (!check.totalCents)
    fail("Enter a selling price on each line before sending.");
  if (
    [
      "ready",
      "date",
      "days",
      "fees",
      "costCents",
      "totalCents",
      "unitCents",
      "fromStock",
      "unpriced",
    ].some((k) => line[k] !== check[k])
  )
    fail(
      "The schedule or price changed. Save and review the new quote before sending.",
    );
}
