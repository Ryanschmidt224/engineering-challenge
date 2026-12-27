import { beginActivity } from "./activity-feedback.js";
import { contextMenu } from "./context-menu.js";
import { readControl } from "./part-page-mode.js";
import { partHref } from "./part-links.js";
import { button } from "./ui.js";
import { node } from "./workshop-ui.js";

// A local placement may point at a project pin created before its source
// became configurable. Look up the source by identity, never its display name.
export function assemblyOptions(state, tree, item, row) {
  if (
    !item.is_assembly ||
    state.project.archived_at ||
    (state.librarySpace && !row.parent_id)
  )
    return;
  const pins = state.libraryLinks || [];
  const records = state.libraryItems || [];
  const pin = pins.find((p) => p.item_id === item.id);
  const source = records.find(
    (r) =>
      r.projectId === (pin?.source_project_id || state.project.id) &&
      r.itemId === (pin?.source_item_id || item.id),
  );
  const build = source?.assemblyBuild || item.fields?.assemblyBuild;
  const master = build
    ? records.find(
        (r) => r.projectId === build.projectId && r.itemId === build.itemId,
      )
    : source;
  const spec = master?.assemblyConfig;
  if (!spec || master.archived || master.detached) return;

  // Only the assembly boundary can be exchanged. Replacing a nested line
  // inside a fixed build would give its part number two different BOMs.
  const locked = tree
    .path(row)
    .slice(0, -1)
    .some((ancestor) => {
      const owner = tree.definitions.get(ancestor.item_id);
      return (
        owner.fields?.assemblyBuild ||
        owner.fields?.assemblyConfig?.rootId === ancestor.id ||
        pins.some((p) => p.item_id === owner.id)
      );
    });
  if (
    locked ||
    (!pin &&
      (build?.occurrenceId === row.id ||
        (!row.parent_id && !build && spec.rootId === row.id)))
  )
    return;
  const choices = numberedOptions(records, master);
  if (!choices.some((c) => c.id !== build?.buildId)) return;
  return { choices, master, build };
}

export function numberedOptions(records, master) {
  return master.assemblyConfig.builds.flatMap((option) => {
    if (!option.itemId) return [];
    const target = records.find(
      (r) =>
        r.projectId === master.projectId &&
        r.itemId === option.itemId &&
        !r.archived &&
        !r.detached &&
        r.occurrenceId,
    );
    return target ? [{ ...option, target }] : [];
  });
}

export function selectionAction(ctx, item, row, options, line, trigger) {
  return {
    label: "Select configuration",
    run() {
      if (document.querySelector("[data-unsaved-page-edit]")) {
        ctx.notify(
          "Save or cancel the current edit before changing a configuration.",
        );
        return;
      }
      line.closest(".project-part-page")?.bsEditPage?.();
      choose(ctx, item, row, options, line, trigger);
    },
  };
}

export function addChoiceControl(ctx, scope, entry, line) {
  const { item, row } = entry;
  const options = assemblyOptions(ctx.client.state, scope.tree, item, row);
  if (!options) return;
  const trigger = readControl(
    button(options.build?.name || "Select configuration", () => action.run(), {
      small: true,
    }),
  );
  trigger.classList.add("assembly-current");
  trigger.setAttribute(
    "aria-label",
    "Select configuration for " +
      item.part_number +
      " · " +
      (options.build?.name || "Template"),
  );
  trigger.setAttribute("aria-expanded", "false");
  const action = selectionAction(ctx, item, row, options, line, trigger);
  const label = line.children[1];
  const suffix = options.build && " · " + options.build.name;
  if (suffix && label.textContent.endsWith(suffix))
    label.textContent = label.textContent.slice(0, -suffix.length);
  line.append(trigger);
  function menu(e, keyboard) {
    e.preventDefault();
    e.stopPropagation();
    contextMenu(trigger, keyboard ? null : e, [action]);
  }
  line.oncontextmenu = (e) => menu(e, false);
  line.onkeydown = (e) => {
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))
      menu(e, true);
  };
}

function choose(ctx, item, row, { choices, master, build }, line, trigger) {
  const { client, projectId } = ctx;
  const revision = client.state.project.revision;
  const tree = line.closest("nav");
  if (
    tree.querySelector("[aria-busy=true]") ||
    tree.getAttribute("aria-busy") === "true"
  )
    return;
  const prior = tree.querySelector(".assembly-select");
  if (prior) {
    prior.querySelector("select").focus();
    return;
  }
  const panel = node("div", "", "assembly-select");
  panel.dataset.pageEdit = "";
  const heading = node("strong", "Select configuration");
  const select = node("select", "", "field");
  select.setAttribute("aria-label", "Configuration for this occurrence");
  const summary = node("p", "", "muted");
  const actions = node("div", "", "ui-actions");
  const warn = node("div", "", "error");
  warn.setAttribute("role", "alert");
  const open = node("a", "Open configuration");
  const save = button("Apply to this occurrence", apply, {
    variant: "primary",
    small: true,
  });
  let busy = false;
  function close() {
    if (busy) return;
    panel.remove();
    trigger.setAttribute("aria-expanded", "false");
    trigger.focus();
  }
  actions.append(save, button("Cancel", close, { small: true }), open);
  for (const choice of choices) {
    select.append(
      new Option(
        choice.number +
          " · " +
          choice.name +
          (choice.id === build?.buildId ? " (current)" : ""),
        choice.id,
      ),
    );
  }
  const initial = build?.buildId || master.assemblyConfig.defaultId;
  if (choices.some((c) => c.id === initial)) select.value = initial;
  const selected = () => choices.find((c) => c.id === select.value);
  select.onchange = () => {
    const option = selected();
    save.disabled = option.id === build?.buildId;
    open.href = partHref(option.target);
    warn.textContent = "";
    summary.textContent =
      "This changes only " +
      item.part_number +
      " here. Quantity stays " +
      row.quantity +
      " " +
      row.unit +
      ". Other occurrences keep their selections.";
  };
  select.onchange();
  panel.append(heading, select, summary, warn, actions);
  panel.onkeydown = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  };
  trigger.setAttribute("aria-expanded", "true");
  line.after(panel);
  select.focus();

  async function apply() {
    if (busy || save.disabled) return;
    if (document.querySelector("[data-unsaved-page-edit]")) {
      warn.textContent = "Finish saving your edits first.";
      return;
    }
    busy = true;
    select.disabled = true;
    save.disabled = true;
    panel.setAttribute("aria-busy", "true");
    const done = beginActivity(panel, "Updating this occurrence…");
    try {
      const { target } = selected();
      const pin = client.state.libraryLinks?.find(
        (p) =>
          p.source_project_id === target.projectId &&
          p.source_item_id === target.itemId,
      );
      const local = client.state.items.find((i) => i.id === pin?.item_id);
      const result = await client.write(
        projectId,
        "/switch-part",
        "POST",
        {
          occurrenceId: row.id,
          itemId: item.id,
          sourceProjectId: target.projectId,
          sourceItemId: target.itemId,
          sourceOccurrenceId: target.occurrenceId,
          sourceRevision:
            local?.revision_level ||
            (target.projectId !== projectId && target.release?.level) ||
            target.revision_level,
        },
        revision,
      );
      if (!panel.isConnected) return;
      const refresh =
        !ctx.partsView && ctx.occurrenceId === row.id
          ? ctx.navigate(projectId, result.itemId, "part", result.occurrenceId)
          : ctx.refresh();
      if ((await refresh) === false)
        return ctx.notify(
          "Saved. Reopen the assembly to see this configuration.",
        );
      ctx.notify(target.part_number + " now used in this position.");
      document
        .querySelector(
          '[data-component-id="' + result.occurrenceId + '"] .assembly-current',
        )
        ?.focus({ preventScroll: true });
    } catch (e) {
      warn.textContent = e.message;
    } finally {
      done();
      busy = false;
      select.disabled = false;
      save.disabled = false;
      panel.removeAttribute("aria-busy");
    }
  }
}
