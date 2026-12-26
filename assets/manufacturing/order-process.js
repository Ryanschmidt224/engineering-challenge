import { node } from "../workshop-ui.js";
import { action, field } from "./controls.js";
import { operationDetails } from "./details.js";
import {
  newManufacturingSetup,
  normalizeManufacturing,
  MAX_SETUPS,
  MAX_OPERATIONS,
} from "./model.js";
import { linkedOrder } from "./route-po-model.js";

export const instructions = "Instructions";
const content = (op) => ({
  title: op.title,
  details: op.details,
  setups: op.setups || [],
});
export function modified(order, item) {
  const saved = item.fields.manufacturing?.operations || [];
  return (
    order.processModified &&
    (saved.length !== order.operations.length ||
      order.operations.some(
        (op, i) =>
          op.sourceOpId !== saved[i]?.id ||
          JSON.stringify(content(op)) !== JSON.stringify(content(saved[i])),
      ))
  );
}

// Copy only reusable instructions into the current plan. Preserve the part's
// estimates, routing, assignments, history and notes, including later edits.
export async function publishProcess(ctx, item, order) {
  const plan = item.fields.manufacturing || newManufacturingSetup();
  const operations = order.operations.map((op) => {
    const id = op.sourceOpId;
    const base = plan.operations.find((row) => row.id === id);
    if (!base && op.source !== "in-house")
      throw Error("Review the removed vendor operation on the part first.");
    return { ...(base || { id, source: "in-house" }), ...content(op) };
  });
  const project = ctx.client.state.project;
  const result = await ctx.client.write(
    order.projectId,
    "/items/" + item.id + "/manufacturing",
    "PATCH",
    {
      occurrenceId: order.occurrenceId,
      plan: normalizeManufacturing({ ...plan, workOrders: true, operations }),
      newTemplates: order.templates || [],
    },
    project.revision,
  );
  item.fields.manufacturing = result.plan;
}
export function processEditor({
  ctx,
  order,
  op,
  state,
  sheet,
  save,
  guard,
  reload,
}) {
  const steps = order.operations.map((row) =>
    structuredClone({ id: row.id, ...content(row) }),
  );
  const index = steps.findIndex((row) => row.id === op.id);
  const active = steps[index];
  const templates = [];
  const entryDrafts = new Map();
  const locked = (row) =>
    !row ||
    !!(
      row.progress ||
      linkedOrder(state.orders || [], { ...order, opId: row.id })
    );
  const bar = node("div", "", "wo-inline");
  const problem = node("div", "", "wo-error");
  problem.setAttribute("role", "alert");
  sheet.append(bar, problem);
  let busy = false,
    upload = Promise.resolve();
  function report(message) {
    problem.replaceChildren(message, action("Discard edits", reload));
  }
  async function commit(target = active) {
    if (busy) return;
    if (entryDrafts.size) {
      problem.textContent = "Finish the open instruction first.";
      return;
    }
    busy = true;
    guard(true);
    if (!(await save({ steps, templates }, steps.indexOf(target)))) {
      report("Instructions were not saved. ");
      problem.append(action("Retry save", () => commit(target)));
    }
    busy = false;
  }
  function add() {
    if (entryDrafts.size || busy) return;
    const title = field("New operation", "", null, { max: 80, required: true });
    title.placeholder = "Operation name";
    const form = node("form", "", "wo-inline");
    const create = action("Add to order");
    create.type = "submit";
    form.append(title, create, action("Cancel", reload));
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!title.value.trim()) return;
      const next = {
        id: null,
        title: title.value.trim(),
        details: [],
        setups: [],
      };
      steps.push(next);
      commit(next);
    };
    guard(true);
    sheet.replaceChildren(form, problem);
    title.focus();
  }
  if (steps.length < MAX_OPERATIONS) bar.append(action("Add operation", add));
  if (locked(op)) {
    sheet.append(
      node("p", "Started, completed and purchased operations are locked."),
    );
    return;
  }
  const draft = {
    templates: [...order.templates],
    addTemplate(template) {
      templates.push(template);
      this.templates.push(template);
    },
    update() {
      guard(!!entryDrafts.size || busy);
    },
    save() {
      commit();
    },
    attachPhoto(file, apply) {
      guard(true);
      upload = upload
        .then(async () => {
          const { fileId } = await ctx.client.upload(order.projectId, file, {
            expectedRevision: ctx.client.state.project.revision,
          });
          apply(fileId);
          if (!entryDrafts.size) commit();
        })
        .catch((error) => report(error.message));
    },
  };
  function edit(target, label) {
    const input = field(
      label,
      target.title,
      (value) => {
        target.title = value;
        commit();
      },
      { max: 80, required: true },
    );
    input.addEventListener("input", () =>
      guard(input.value !== target.title || !!entryDrafts.size),
    );
    input.addEventListener("blur", () => {
      if (!input.value.trim()) {
        input.value = target.title;
        guard(!!entryDrafts.size);
      }
    });
    return input;
  }
  bar.prepend(edit(active, "Operation name"));
  for (const [label, offset] of [
    ["Move up", -1],
    ["Move down", 1],
  ]) {
    const next = index + offset;
    if (!locked(order.operations[next]))
      bar.append(
        action(label, () => {
          if (entryDrafts.size) return;
          [steps[index], steps[next]] = [steps[next], steps[index]];
          commit();
        }),
      );
  }
  if (
    steps.length > 1 &&
    !op.note &&
    op.minutes == null &&
    op.actualCost == null &&
    !op.workStatus &&
    order.operations.some((row) => row !== op && !row.progress)
  ) {
    bar.append(
      action("Delete operation", () => {
        if (entryDrafts.size) return;
        problem.replaceChildren(
          "Delete " + op.title + " from this order? ",
          action("Keep", () => problem.replaceChildren()),
          action("Confirm delete", () => {
            steps.splice(index, 1);
            commit(steps[index] || steps.at(-1));
          }),
        );
      }),
    );
  }
  function details(target) {
    sheet.append(
      operationDetails(ctx, draft, target, {
        entryDrafts,
        refresh: reload,
        onDetailsChange() {},
      }),
    );
  }
  details(active);
  for (const setup of active.setups) {
    const row = node("div", "", "wo-inline");
    row.append(
      edit(setup, "Setup name"),
      action("Remove setup", () => {
        if (entryDrafts.size) return;
        problem.replaceChildren(
          "Remove " + setup.title + "? ",
          action("Keep", () => problem.replaceChildren()),
          action("Confirm removal", () => {
            active.setups = active.setups.filter((s) => s !== setup);
            commit();
          }),
        );
      }),
    );
    sheet.append(row);
    details(setup);
  }
  if (active.setups.length < MAX_SETUPS)
    sheet.append(
      action("Add setup", () => {
        if (entryDrafts.size) return;
        active.setups.push({
          id: crypto.randomUUID(),
          title: "Setup " + (active.setups.length + 1),
          details: [],
        });
        commit();
      }),
    );
}
