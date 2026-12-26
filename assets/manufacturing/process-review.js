import { resolveEntry } from "./workflow.js";
import { routedTo } from "./departments.js";
import {
  manufacturingReferences,
  newManufacturingSetup,
  normalizeManufacturing,
} from "./model.js";

export function content(op) {
  return { title: op.title, details: op.details, setups: op.setups || [] };
}

const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Historical instructions intentionally omit photos. An absent photo in a
// snapshot is never a request to remove one from the current part.
export function reusableContent(order, op, saved) {
  if (!order.completedAt && !order.sourceWorkOrderId) return content(op);
  function details(rows, current = []) {
    const next = !order.completedAt
      ? structuredClone(rows)
      : rows
          .filter((d) => d.kind !== "photo")
          .map(({ photoIds, ...detail }) => detail);
    for (const [index, detail] of current.entries()) {
      if (detail.kind === "photo" && !next.some((d) => d.id === detail.id))
        next.splice(index, 0, detail);
      if (!detail.photoIds?.length) continue;
      const match = next.find(
        (d) => d.id === detail.id && d.kind === "instructions",
      );
      if (match)
        match.photoIds = [
          ...new Set([...(match.photoIds || []), ...detail.photoIds]),
        ];
      else next.splice(index, 0, detail);
    }
    return next;
  }
  const setups = (op.setups || []).map((setup) => ({
    ...setup,
    details: details(
      setup.details,
      saved?.setups?.find((s) => s.id === setup.id)?.details,
    ),
  }));
  for (const setup of saved?.setups || [])
    if (
      !setups.some((s) => s.id === setup.id) &&
      details([], setup.details).length
    )
      setups.push(setup);
  return {
    title: op.title,
    details: details(op.details, saved?.details),
    setups,
  };
}

// Changes apply by stable operation ID. Unselected rows stay exactly where
// they were. New steps go beside their nearest selected predecessor. A
// separate choice reorders shared steps without dropping newer part steps.
export function processReview(order, item, { stale, team, features }) {
  const plan = item.fields.manufacturing || newManufacturingSetup();
  const saved = new Map(plan.operations.map((op) => [op.id, op]));
  const orderIds = order.operations.map((op) => op.sourceOpId);
  const shared = orderIds.filter((id) => saved.has(id));
  const current = [...saved.keys()].filter((id) => shared.includes(id));
  const changes = [];
  const closed = !!order.completedAt;
  const selected = !closed && !stale;
  const sequence = !equal(shared, current) && {
    label: "Use work order sequence",
    selected,
  };
  if (sequence) changes.push(sequence);
  for (const op of order.operations) {
    const id = op.sourceOpId;
    const base = saved.get(id);
    const next = reusableContent(order, op, base);
    const different = !base || !equal(content(base), next);
    const source = base?.source || "in-house";
    if (source !== op.source) {
      changes.push({
        label:
          "Review " + op.title + " on the part first. Its source has changed.",
        unavailable: true,
      });
      continue;
    }
    const change = {
      label: base
        ? "Update " +
          base.title +
          (base.title === op.title ? "" : " to " + op.title)
        : "Add " + op.title,
      selected,
      id,
      patch: next,
      before: base,
      after: next,
    };
    if (different) changes.push(change);
    // Optional defaults require a separate choice. Actual time is a batch
    // total, so deduct the existing setup once before calculating labor.
    function optional(label, patch) {
      changes.push({
        id,
        label: op.title + " · " + label,
        patch,
        selected: false,
        requires: base ? null : change,
      });
    }
    // Use active directory names on proposed defaults. The record itself
    // continues showing the names that were in effect when the job closed.
    const person = resolveEntry(team.people, op.assigneeId, op.assignee);
    if (
      features.team &&
      !person?.archived &&
      (person || (op.department && !op.assignee && !op.assigneeId)) &&
      (person?.id !== base?.assigneeId || op.department !== base?.department)
    ) {
      optional("Assign to " + routedTo(op, person), {
        assigneeId: person?.id,
        assignee: person?.name || "",
        department: op.department,
      });
    }
    const vendor = resolveEntry(team.vendors, op.vendorId, op.vendor);
    if (
      features.purchasing &&
      source === "outside" &&
      op.vendor &&
      !vendor?.archived &&
      (!op.vendorId || vendor) &&
      (op.vendorId !== base?.vendorId || op.vendor !== base?.vendor)
    ) {
      const name = vendor?.name || op.vendor;
      optional("Use vendor " + name, {
        vendorId: vendor?.id,
        vendor: name,
        timing: undefined,
      });
    }
    const setup = base?.setup || 0;
    if (
      source === "in-house" &&
      op.minutes != null &&
      op.minutes >= setup &&
      order.quantity > 0 &&
      order.unit.toLowerCase() === "pcs"
    ) {
      const labor =
        Math.round(((op.minutes - setup) / order.quantity) * 100) / 100;
      if (labor !== base?.labor && labor <= 1e7)
        optional(
          "Estimate " +
            labor +
            " labor min/part (" +
            op.minutes +
            " min less " +
            setup +
            " setup min, divided by " +
            order.quantity +
            ")",
          { labor },
        );
    }
  }
  for (const base of saved.values())
    if (!orderIds.includes(base.id)) {
      changes.push({
        label: "Remove " + base.title + " from the part",
        id: base.id,
        remove: true,
        before: base,
        selected: false,
      });
    }

  function preview() {
    const rows = new Map(saved);
    for (const change of changes) {
      const { id, patch } = change;
      if (!change.selected || (change.requires && !change.requires.selected))
        continue;
      if (change.remove) rows.delete(id);
      if (patch)
        rows.set(id, {
          ...(rows.get(id) || { id, source: "in-house" }),
          ...patch,
        });
    }
    let i = 0;
    const ids = [...saved.keys()]
      .filter((id) => rows.has(id))
      .map((id) =>
        sequence?.selected && shared.includes(id) ? shared[i++] : id,
      );
    let prev;
    for (const id of orderIds) {
      if (!rows.has(id)) continue;
      if (!saved.has(id)) ids.splice(prev ? ids.indexOf(prev) + 1 : 0, 0, id);
      prev = id;
    }
    return ids.map((id) => rows.get(id));
  }
  function prepare() {
    const operations = preview();
    if (!operations.length)
      throw Error("Keep at least one operation on the part.");
    const next = normalizeManufacturing({
      ...plan,
      workOrders: true,
      operations,
    });
    const needed = new Set(manufacturingReferences(next, "instructions"));
    return {
      plan: next,
      newTemplates: (order.templates || []).filter((t) => needed.has(t.id)),
    };
  }
  return { changes, preview, prepare };
}
