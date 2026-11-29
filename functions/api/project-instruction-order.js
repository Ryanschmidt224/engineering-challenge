import {
  instructionTree,
  recordTree,
  recordParentAllowed,
} from "../../assets/project-instruction-model.js";
import { commitProjectCommand } from "./project-command.js";
import {
  rows,
  decode,
  itemContext,
  unchangedProject,
  addEvent,
} from "./project-state.js";

// One guarded command moves entries with their children and reorders the visible
// sequence. Historical configurations, original step evidence and files stay fixed.
export async function orderInstructions(db, input, project, itemId, data) {
  await itemContext(db, project.id, itemId);
  const steps = (
      await rows(
        db,
        "SELECT * FROM engine_steps WHERE project_id=? AND item_id=?",
        project.id,
        itemId,
      )
    ).map(decode),
    tree = instructionTree(steps),
    active = steps.filter(tree.active),
    records = (
      await rows(
        db,
        "SELECT * FROM engine_records WHERE project_id=? AND item_id=?",
        project.id,
        itemId,
      )
    ).map(decode),
    owned = records.filter((r) => active.some((s) => s.id === r.step_id));
  if (
    !Array.isArray(data.order) ||
    data.order.length !== active.length ||
    new Set(data.order).size !== active.length ||
    data.order.some((id) => !active.some((s) => s.id === id))
  )
    throw Error("Provide the complete active instruction sequence.");
  if (
    !Array.isArray(data.entries) ||
    data.entries.length !== owned.length ||
    new Set(data.entries.map((r) => r.id)).size !== owned.length
  )
    throw Error("Provide each instruction entry exactly once.");
  const counts = new Map(),
    next = data.entries.map((value) => {
      const old = owned.find((r) => r.id === value.id);
      if (!old || !active.some((s) => s.id === value.stepId))
        throw Error("Choose an entry and destination on this part.");
      const parent_record_id = value.parentId ?? null,
        key = value.stepId + ":" + parent_record_id,
        sort_order = counts.get(key) || 0;
      counts.set(key, sort_order + 1);
      return { ...old, step_id: value.stepId, parent_record_id, sort_order };
    });
  recordTree([
    ...records.filter((r) => !owned.some((o) => o.id === r.id)),
    ...next,
  ]);
  for (const row of next) {
    const old = owned.find((r) => r.id === row.id);
    if (
      row.parent_record_id !== old.parent_record_id &&
      !recordParentAllowed(next, row, row.parent_record_id)
    )
      throw Error("Only one nested entry level is supported.");
  }
  const beforeOrder = [];
  const walk = (parent = null) => {
    for (const step of tree.children(parent).filter(tree.active)) {
      beforeOrder.push(step.id);
      walk(step.id);
    }
  };
  walk();
  const stepChanged =
      JSON.stringify(beforeOrder) !== JSON.stringify(data.order),
    changed = next.filter((row) => {
      const old = owned.find((r) => r.id === row.id);
      return (
        old.step_id !== row.step_id ||
        old.parent_record_id !== row.parent_record_id ||
        old.sort_order !== row.sort_order
      );
    });
  if (!stepChanged && !changed.length)
    return unchangedProject(db, project, input);
  const structure = (row) => ({
    id: row.id,
    step_id: row.step_id,
    parent_record_id: row.parent_record_id,
    sort_order: row.sort_order,
  });
  return commitProjectCommand(db, input, (w) => {
    if (stepChanged)
      for (const [sort_order, id] of data.order.entries())
        w.update(
          "engine_steps",
          { parent_id: null, sort_order },
          { project_id: project.id, id, retired_at: null },
        );
    for (const row of changed)
      w.update(
        "engine_records",
        {
          step_id: row.step_id,
          parent_record_id: row.parent_record_id,
          sort_order: row.sort_order,
          updated_at: w.createdAt,
        },
        { project_id: project.id, id: row.id },
      );
    addEvent(
      w,
      project.id,
      itemId,
      "instruction_order_changed",
      "Work instructions reordered",
      {
        before: {
          order: beforeOrder,
          entries: changed.map((r) =>
            structure(owned.find((o) => o.id === r.id)),
          ),
        },
        after: { order: data.order, entries: changed.map(structure) },
      },
    );
    return { itemId };
  });
}
