import { text } from "./sales-lines.js";
import { priorityLabels } from "../../assets/manufacturing/lead-time.js";

function invalid() {
  throw Object.assign(Error("Check the unfinished quote fields."), {
    status: 400,
  });
}

// Incomplete inputs belong to a worksheet, never to a priced line. Keep the
// input limits even for partial values and drop computed totals, approvals,
// component snapshots and any other client-supplied record fields.
function worksheetLine(row) {
  if (!["custom", "stock", "service", "configured"].includes(row?.kind))
    invalid();
  const line = {
    kind: row.kind,
    priority:
      typeof row.priority === "string" &&
      Object.hasOwn(priorityLabels, row.priority)
        ? row.priority
        : "standard",
    requested: text(row.requested ?? "", "line date", 10),
    group: text(row.group ?? "", "pricing group", 40),
  };
  for (const name of [
    "quantity",
    "fixedCents",
    "rawPrice",
    "leadDays",
    "margin",
    "rate",
    "material",
    "setup",
    "cycle",
    "service",
    "extra",
  ]) {
    if (!Object.hasOwn(row, name)) continue;
    if (row[name] !== null && !Number.isFinite(row[name])) invalid();
    line[name] = row[name];
  }
  if (row.kind === "configured") {
    const { id, revision, selection = [] } = row.configuration || {};
    if (!Array.isArray(selection) || selection.length > 64) invalid();
    line.configuration = {
      id: text(id ?? "", "configuration", 80),
      revision: Number.isSafeInteger(revision) ? revision : undefined,
      selection: selection.map((item) => text(item, "selection", 80, true)),
    };
  } else if (row.kind === "service") {
    if (row.requiresLine != null) {
      if (
        !Number.isInteger(row.requiresLine) ||
        row.requiresLine < 1 ||
        row.requiresLine > 29
      )
        invalid();
      line.requiresLine = row.requiresLine;
    }
    line.description = text(row.description ?? "", "description", 180);
    line.unit = text(row.unit ?? "", "unit", 20);
  } else {
    line.stockId = text(row.stockId ?? "", "stock item", 80);
    if (row.needsCostDefaults === true) line.needsCostDefaults = true;
  }
  return line;
}

export function unfinishedQuote(input, date) {
  const { notes = "", lines } = input || {};
  if (
    !Array.isArray(lines) ||
    !lines.length ||
    lines.length > 30 ||
    typeof notes !== "string" ||
    notes.length > 2000 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(notes)
  )
    invalid();
  return {
    date,
    customer: text(input.customer ?? "", "customer name", 120),
    rfq: text(input.rfq ?? "", "customer RFQ", 80),
    notes,
    valid: text(input.valid ?? "", "expiration", 10),
    requested: text(input.requested ?? "", "requested date", 10),
    lines: [],
    worksheet: lines.map(worksheetLine),
  };
}
