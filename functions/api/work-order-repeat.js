import {
  newManufacturingSetup,
  normalizeManufacturing,
} from "../../assets/manufacturing/model.js";
import { blankSetup } from "./work-order-process.js";

// The caller has already validated the current project revision, placement
// and release status. Read the source from that owner's ledger. A browser
// can choose an earlier job but cannot supply its routing or approvals.
export function repeatSetup(state, sourceId, ref, item, team) {
  const job =
    state.historicalSource ||
    state.workOrders.find((row) => row.id === sourceId);
  if (
    !job ||
    job.id !== sourceId ||
    job.historySummary ||
    !job.completedAt ||
    job.cancelledAt ||
    job.scrappedAt ||
    job.autoRelease ||
    job.releaseId ||
    job.assembly ||
    job.reviewHold ||
    job.revisionHold?.blocked ||
    job.operations.some((op) => op.awaitingApproval || op.reviewHold) ||
    job.draftLevel !== item.revision_level ||
    Object.entries(ref).some(([key, value]) => job[key] !== value)
  )
    throw Error(
      "Choose a completed prototype work order for this part, placement and revision.",
    );

  // Keep these fields deliberately narrow. Every execution gets fresh
  // operation IDs, dates, stock reservations and completion events. Route,
  // assignee, vendor, estimates and approvals must never come from history.
  const saved = item.fields.manufacturing || newManufacturingSetup();
  function details(rows) {
    return rows
      .filter((d) => d.kind !== "photo")
      .map(({ photoIds, ...detail }) => detail);
  }
  const operations = job.operations.map((op) => {
    const id = op.sourceOpId;
    const current = saved.operations.find((row) => row.id === id);
    if (
      (current && current.source !== op.source) ||
      (!current && op.source !== "in-house")
    )
      throw Error(
        "Review the vendor and source on the part before repeating this work order.",
      );
    const base = current || blankSetup(op.title, team).operations[0];
    return {
      ...base,
      id,
      title: op.title,
      details: details(op.details),
      setups: (op.setups || []).map((setup) => ({
        id: setup.id,
        title: setup.title,
        details: details(setup.details),
      })),
    };
  });
  return {
    plan: normalizeManufacturing({
      ...newManufacturingSetup(),
      rate: saved.rate,
      priority: saved.priority,
      operations,
    }),
    templates: job.templates || [],
  };
}
