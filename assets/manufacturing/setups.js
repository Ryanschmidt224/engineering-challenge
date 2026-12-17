import { node } from "../workshop-ui.js";
import { action, edit, field, labeled } from "./controls.js";
import { operationDetails } from "./details.js";
import { MAX_SETUPS } from "./model.js";
import { icon } from "./icons.js";

export function addSetupControl(draft, op, open) {
  if ((op.setups?.length || 0) >= MAX_SETUPS) return;
  const add = action("Add setup", () => {
    const id = crypto.randomUUID();
    (op.setups ??= []).push({ id, title: "", details: [] });
    draft.save();
    open(id);
  });
  add.classList.add("mfg-add-setup");
  add.prepend(icon("plus"));
  return add;
}

export function setupPage(
  ctx,
  draft,
  operation,
  setup,
  { entryDrafts, refresh, onDetailsChange, remove },
) {
  const section = node("div", "", "mfg-setup");
  const name = "Setup " + (operation.setups.indexOf(setup) + 1);
  const title = node("strong", setup.title, "mfg-read-cell");
  const control = field(
    name + " name",
    setup.title,
    (value) => {
      setup.title = value;
      title.textContent = value;
      draft.save();
    },
    { max: 80 },
  );
  const details = operationDetails(ctx, draft, setup, {
    entryDrafts,
    onDetailsChange,
    refresh,
  });
  const controls = edit(node("div", "", "mfg-setup-controls"));
  const ask = action("Remove setup", () => {
    const keep = action("Keep", () => {
      controls.replaceChildren(ask);
      ask.focus();
    });
    const confirm = action("Remove setup", () => {
      if (entryDrafts.has(setup.id)) return;
      operation.setups.splice(operation.setups.indexOf(setup), 1);
      draft.save();
      remove();
    });
    confirm.classList.add("mfg-remove");
    controls.replaceChildren(
      node("span", "Remove this setup and all its details?"),
      keep,
      confirm,
    );
    keep.focus();
  });
  controls.append(ask);
  section.append(
    title,
    edit(labeled("Setup name", control)),
    details,
    controls,
  );
  return section;
}
