import { featureVisibility } from "../feature-visibility.js";
import { websiteSettings } from "../website-settings-client.js";
import { node } from "../workshop-ui.js";
import { action, edit, field } from "./controls.js";
import { operationTypes, MAX_OPERATIONS } from "./model.js";
import { icon } from "./icons.js";

// New operations enter the shared plan only after the user chooses a name.
export function operationChooser(
  operations,
  initial,
  choose,
  cancel,
  assembly = false,
) {
  const titles = [
    ...new Set([
      ...(assembly
        ? [
            "Pick components",
            "Clean",
            "Assembly",
            "Mechanical assembly",
            "Electrical assembly",
            "Install firmware",
            "Functional test",
            "Final inspection",
            "Pack",
          ]
        : []),
      ...operationTypes,
      ...(websiteSettings().operationFields || []).map((row) => row.title),
      ...operations.map((row) => row.title).filter(Boolean),
    ]),
  ];
  const root = edit(node("div", "", "mfg-chooser"));
  const input = field("Operation name", initial, null, { max: 80 });
  input.placeholder = "Find or type an operation";
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", "Choose operation");
  input.autocomplete = "off";
  const options = node("div", "", "mfg-choices");
  const dismiss = action("", cancel);
  dismiss.setAttribute("aria-label", "Cancel");
  dismiss.append(icon("close"));
  const search = node("div", "", "mfg-search");
  search.append(input, dismiss);
  root.append(search, options);
  // Safari may blur the input without focusing the option before its click.
  root.addEventListener("mousedown", (event) => {
    if (event.target.closest("button")) event.preventDefault();
  });
  const normalize = (text) => text.trim().replace(/\s+/g, " ").toLowerCase();
  let typed = false;
  function filter(event) {
    typed = !!event;
    const query = event ? normalize(input.value) : "";
    const results = titles.filter(
      (name) =>
        (featureVisibility().purchasing ||
          normalize(name) !== "order material") &&
        normalize(name).includes(query),
    );
    options.replaceChildren();
    for (const name of results)
      options.append(action(name, () => choose(name)));
    if (query && !results.some((name) => normalize(name) === query)) {
      const custom = input.value.trim().replace(/\s+/g, " ");
      const button = action("Use “" + custom + "”", () => choose(custom));
      button.prepend(icon("plus"));
      options.append(button);
    }
  }
  root.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    const current = event.target;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    } else if (current === input && event.key === "Enter") {
      event.preventDefault();
      if (initial && !typed) cancel();
      else options.firstElementChild?.click();
    } else if (
      current !== dismiss &&
      ["ArrowDown", "ArrowUp"].includes(event.key)
    ) {
      event.preventDefault();
      if (current === input)
        (event.key === "ArrowDown"
          ? options.firstElementChild
          : options.lastElementChild
        )?.focus();
      else
        (
          (event.key === "ArrowDown"
            ? current.nextElementSibling
            : current.previousElementSibling) || input
        ).focus();
    }
  });
  input.addEventListener("input", filter);
  filter();
  return root;
}

export function copyOperation(original, directory) {
  const op = structuredClone(original);
  op.id = crypto.randomUUID();
  delete op.progress;
  delete op.specs?.verify;
  delete op.specs?.verified;
  for (const [kind, key] of [
    ["people", "assignee"],
    ["vendors", "vendor"],
  ]) {
    const entry = directory.current(kind, op);
    if (entry?.archived || (op[key + "Id"] && !entry)) {
      delete op[key + "Id"];
      op[key] = "";
      if (key === "vendor") {
        delete op.partCost;
        delete op.batchCost;
      }
    }
  }
  // Keep the referenced photos and templates, but never share entry identities.
  for (const section of [op, ...(op.setups || [])]) {
    if (section !== op) section.id = crypto.randomUUID();
    for (const entry of section.details) entry.id = crypto.randomUUID();
  }
  return op;
}

export function operationActions({
  op,
  operations,
  move,
  duplicate,
  remove,
  close,
  hasDraft,
}) {
  const toolbar = edit(node("div", "", "mfg-tools"));
  const at = operations.indexOf(op);
  const lastLocked = operations.findLastIndex((row) => row.progress);
  function command(label, symbol, fn) {
    const control = action(label, fn);
    control.prepend(icon(symbol));
    toolbar.append(control);
    return control;
  }
  if (!op.progress) {
    if (at > 0 && (!op.title || at > lastLocked + 1))
      command("Move up", "up", () => move(operations[at - 1].id, false));
    if (at < operations.length - 1)
      command("Move down", "down", () => move(operations[at + 1].id, true));
  }
  if (operations.length < MAX_OPERATIONS)
    command("Duplicate", "layers", duplicate);
  if (!op.progress) {
    const ask = command("Remove operation", "remove", () => {
      const prompt = node(
        "strong",
        "Remove " + (op.title || "this operation") + " from this part?",
      );
      const keep = action("Keep", close);
      toolbar.replaceChildren(prompt, keep);
      command("Remove operation", "remove", remove).classList.add("mfg-remove");
      keep.focus();
    });
    ask.classList.add("mfg-remove");
    ask.disabled = hasDraft;
    if (hasDraft)
      ask.title =
        "Finish or cancel the open details before removing this operation.";
  }
  command("Close", "close", close);
  toolbar.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
  });
  return toolbar;
}
