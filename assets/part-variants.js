import { sourceDisplayLabel } from "./project-sourcing.js";
import { featureVisibility } from "./feature-visibility.js";
import { beginActivity } from "./activity-feedback.js";
import { readControl } from "./part-page-mode.js";
import { partHref } from "./part-links.js";
import { variantEditor } from "./part-variant-editor.js";
import { information } from "./project-information.js";
import { formatRevisionValue } from "./project-item-model.js";
import { revisionLetter } from "./project-presentation.js";
import { projectTree } from "./project-tree-model.js";
import { node, checkbox } from "./workshop-ui.js";

const button = (...args) => window.BSUI.button(...args);
const same = (a, b) =>
  !!a && !!b && a.itemId === b.itemId && a.projectId === b.projectId;
const rev = (row) => revisionLetter(row.revision_level || 1);
// One-step undo is scoped to the current project revision. Reloading or
// editing the project cannot replay a stale placement change.
const views = new WeakMap();

function openItem(row, label) {
  const link = node("a", label);
  link.href = partHref(row, { details: true });
  return link;
}

function inputPanel(original, current, quantity) {
  const heading =
    original.part_number + " · Rev " + rev(original) + " · Read only";
  const panel = information(heading, [
    ["Part name", original.name],
    ["Configuration", original.label],
    [
      "Part source",
      sourceDisplayLabel(original.source, featureVisibility().purchasing),
    ],
    ["Manufacturer", original.manufacturer],
    ["Mfr. number", original.mpn],
    ["Outside vendor", featureVisibility().purchasing ? original.vendor : null],
    ["Description", original.description],
    ["Dimensions", original.dimensions],
    ["Material", original.material],
    ["Finish", original.finish],
    ...(original.specs || []).map((s) => [
      s.label,
      formatRevisionValue({ ...s, present: Object.hasOwn(s, "value") }),
    ]),
    [
      "Input",
      "1 per finished part" +
        (quantity == null ? "" : " · " + quantity + " required here"),
    ],
  ]);
  if (current) panel.append(openItem(current, "Open original part"));
  return panel;
}

function relation(candidate, current) {
  if (same(candidate, current)) return "current";
  const a = candidate.variant,
    b = current.variant;
  if (a?.familyId && a.familyId === b?.familyId) return "configuration";
  if (same(a?.original, current)) return "modification";
  if (same(b?.original, candidate)) return "original";
  return null;
}

function chooser(rows, current, selected, active, choose) {
  const wrap = node("div", "", "ui-table-scroll");
  const table = node("table", "", "data-table part-variant-table");
  const family = !!current.variant?.familyId;
  table.setAttribute("aria-label", family ? "Configurations" : "Related parts");
  const head = table.createTHead().insertRow();
  for (const label of [
    family ? "Configuration" : "Part",
    "Part no.",
    "Dimensions",
    "Material",
    "Finish",
    "Rev",
    active ? "Here" : "Item",
  ]) {
    const th = node("th", label);
    th.scope = "col";
    head.append(th);
  }
  const body = table.createTBody();
  for (const candidate of rows) {
    const tr = body.insertRow();
    const kind = relation(candidate, current),
      v = candidate.variant || {};
    const name =
      kind === "modification"
        ? "Modified · " + candidate.name
        : kind === "original"
          ? "Original · " + candidate.name
          : v.label || candidate.name;
    const pick = readControl(
      button(name, () => choose(candidate), { variant: "quiet", small: true }),
    );
    pick.setAttribute(
      "aria-label",
      "Preview " + name + " " + candidate.part_number,
    );
    pick.setAttribute("aria-pressed", String(same(candidate, selected)));
    if (same(candidate, selected)) tr.className = "part-variant-selected";
    tr.insertCell().append(pick);
    tr.insertCell().append(openItem(candidate, candidate.part_number));
    for (const value of [v.dimensions, v.material, v.finish, rev(candidate)])
      tr.insertCell().textContent = value || "—";
    tr.insertCell().textContent = same(candidate, current)
      ? active
        ? "In use"
        : "Current"
      : "";
  }
  wrap.append(table);
  return wrap;
}

// Show the exact project placement, even when two positions use the same
// part number. Picking a different position only changes the navigation.
function positionPicker(ctx, rows, onPick) {
  const state = ctx.client.state;
  const uses = rows.flatMap((row) =>
    row.uses.filter((u) => u.projectId === ctx.projectId),
  );
  if (uses.length < 2) return null;
  const tree = projectTree(state.items, state.occurrences);
  const label = node("label", "Position ", "part-variant-position");
  const select = readControl(node("select", "", "ui-control"));
  for (const [index, use] of uses.entries()) {
    const path = tree.path(tree.placements.get(use.occurrenceId));
    const caption = path.map((p) => p.name).join(" / ");
    select.append(
      new Option(
        index +
          1 +
          ". " +
          caption +
          " · " +
          path.at(-1).part_number +
          " · Qty " +
          use.quantity,
        use.occurrenceId,
      ),
    );
  }
  select.value = ctx.occurrenceId;
  select.onchange = () =>
    onPick(uses.find((u) => u.occurrenceId === select.value));
  label.append(select);
  return label;
}

export function partVariants(ctx, item, details, ref) {
  const { client, projectId, itemId, occurrenceId, partsView } = ctx;
  const state = client.state;
  const current = ref.source;
  if (item.kind !== "part" || item.is_tool || item.is_assembly || !current)
    return;
  const variant = current.variant || {},
    original = item.fields.variant?.original || variant.original;
  const enabled = !!variant.familyId;
  const records = state.libraryItems;
  // A related part may already exist in this project at a pinned, older
  // revision. Preview the version that this project will actually use.
  const pins = new Map(
    state.libraryLinks.map((pin) => [
      pin.source_project_id + "/" + pin.source_item_id,
      pin.item_id,
    ]),
  );
  const localItems = new Map(state.items.map((local) => [local.id, local]));
  const rows = [
    current,
    ...records.filter((row) => !same(row, current) && relation(row, current)),
  ].map((row) => {
    // Parts shows the original definitions, independent of project pins.
    if (partsView) return row;
    const local = localItems.get(pins.get(row.projectId + "/" + row.itemId));
    if (!local)
      return row.projectId !== projectId && row.release
        ? {
            ...row,
            name: row.release.name,
            short_name: row.release.short_name,
            revision_level: row.release.level,
          }
        : row;
    return {
      ...row,
      revision_level: local.revision_level,
      variant: {
        ...local.fields.variant,
        familyId: row.variant?.familyId,
        label: local.fields.variant?.label || row.variant?.label,
        original: local.fields.variant?.original || row.variant?.original,
      },
    };
  });
  const was = views.get(client);
  const view =
    was?.projectId === projectId &&
    was.itemId === itemId &&
    was.occurrenceId === occurrenceId
      ? was
      : null;
  if (view || new URLSearchParams(location.search).get("show") === "details")
    details.root.open = true;
  const undo =
    !partsView &&
    view?.revision === state.project.revision &&
    rows.find((r) => same(r, view.undo));
  let selected = rows.find((r) => same(r, view?.preview)) || current;
  const panel = node("div", "", "part-variants");
  const summary = node("div", "", "part-variant-actions");
  const warning = node("p", "", "error");
  warning.setAttribute("role", "alert");
  const controls = details.body.querySelector(":scope > .ui-section__actions");
  const active = partsView
    ? null
    : current.uses.find(
        (u) => u.projectId === projectId && u.occurrenceId === occurrenceId,
      );
  let busy = false;
  if (original) {
    const result = node("div");
    result.append(...details.body.childNodes);
    const tabs = node("div", "", "part-variant-tabs");
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "Part details");
    const snapshot = inputPanel(
      original,
      records.find((r) => same(original, r)),
      active?.effectiveQuantity ?? active?.quantity,
    );
    const modified = readControl(
      button("Modified part", () => tab(false), { variant: "quiet" }),
    );
    const source = readControl(
      button("Original part · " + original.part_number, () => tab(true), {
        variant: "quiet",
      }),
    );
    function tab(showOriginal) {
      modified.setAttribute("aria-pressed", String(!showOriginal));
      source.setAttribute("aria-pressed", String(showOriginal));
      snapshot.hidden = !showOriginal;
      result.hidden = showOriginal;
    }
    tab(false);
    tabs.append(modified, source);
    details.body.append(tabs, result, snapshot);
    result.prepend(panel);
  } else details.body.prepend(panel);
  if (controls) controls.after(panel);
  const currentDetails = Array.from(panel.parentElement.children).filter(
    (row) =>
      row.matches(
        ".ui-section__actions, .ui-information-panel, .project-stack",
      ),
  );

  async function execute(path, payload, after) {
    if (busy) return;
    busy = true;
    warning.textContent = "";
    panel.setAttribute("aria-busy", "true");
    const finish = beginActivity(panel, "Saving part…");
    try {
      const result = await client.write(projectId, path, "POST", payload);
      if (!panel.isConnected) return;
      const { target, preview, previous, message } = after(result);
      views.set(client, {
        projectId,
        itemId: target?.itemId || itemId,
        occurrenceId: target?.occurrenceId || occurrenceId,
        preview,
        undo: previous,
        revision: result.revision,
      });
      const refreshed = target
        ? await ctx.navigate(
            projectId,
            target.itemId,
            "part",
            target.occurrenceId,
          )
        : await ctx.refresh();
      if (refreshed === false) {
        ctx.notify("Saved. Reload to see the new part details.");
        return;
      }
      client.acknowledge(projectId);
      ctx.notify(message);
    } catch (problem) {
      warning.textContent = problem.message;
      if (!panel.isConnected) ctx.notify(problem.message);
    } finally {
      finish();
      panel.removeAttribute("aria-busy");
      busy = false;
    }
  }
  function write(data) {
    const messages = {
      enable: "The current part is the first configuration.",
      disable: "Configurations turned off.",
      edit: "Saved changes.",
      add: "Configuration created.",
      modify: "Modification created.",
    };
    return execute(
      "/items/" + itemId + "/variants",
      { ...data, occurrenceId },
      (result) => ({ preview: result, message: messages[data.action] }),
    );
  }
  function replace(row, reverse = false) {
    return execute(
      "/switch-part",
      {
        occurrenceId,
        itemId,
        ...(row.partId
          ? { sourcePartId: row.partId }
          : {
              sourceProjectId: row.projectId,
              sourceItemId: row.itemId,
            }),
        sourceRevision: row.revision_level,
        sourceOccurrenceId: row.occurrenceId,
      },
      (target) => ({
        target,
        previous: reverse ? null : current,
        message: row.part_number + " now used in this position.",
      }),
    );
  }

  function editor(action) {
    if (busy) return;
    warning.textContent = "";
    const form = variantEditor(ctx, item, action, write, () => {
      draw();
    });
    panel.replaceChildren(form, warning);
    form.querySelector("input").focus();
  }

  function editActions() {
    const group = node("div", "", "part-variant-actions");
    group.dataset.pageEdit = "";
    const toggle = checkbox("Has configurations", enabled, (value) => {
      if (
        !value &&
        rows.some((r) => relation(r, current) === "configuration")
      ) {
        toggle.querySelector("input").checked = true;
        warning.textContent =
          "Keep configurations enabled while other part numbers use this family.";
        return;
      }
      write({ action: value ? "enable" : "disable" }).finally(() => {
        toggle.querySelector("input").checked = enabled;
      });
    });
    group.append(toggle);
    if (enabled)
      group.append(
        button("Add configuration", () => editor("add"), { small: true }),
      );
    if (current.variant)
      group.append(
        button(
          enabled
            ? "Edit configuration"
            : original
              ? "Edit modification"
              : "Edit specifications",
          () => editor("edit"),
          { small: true },
        ),
      );
    group.append(
      button("Create modification", () => editor("modify"), { small: true }),
    );
    return group;
  }
  function draw(focus = false) {
    warning.textContent = "";
    panel.replaceChildren();
    const previewing = !same(selected, current);
    for (const row of currentDetails)
      row.classList.toggle("part-variant-away", previewing);
    if (!ref.pin && !previewing) panel.append(editActions());
    if (enabled || rows.length > 1) {
      panel.append(
        chooser(rows, current, selected, active, (row) => {
          if (busy) return;
          selected = row;
          draw(true);
        }),
      );
    }
    summary.replaceChildren();
    if (!partsView && !state.librarySpace && (enabled || rows.length > 1)) {
      const position = positionPicker(ctx, rows, (use) => {
        views.set(client, {
          projectId,
          itemId: use.itemId,
          occurrenceId: use.occurrenceId,
          preview: selected,
        });
        ctx.navigate(projectId, use.itemId, "part", use.occurrenceId);
      });
      if (position) summary.append(position);
    }
    if (previewing) {
      const v = selected.variant || {};
      panel.append(
        information(
          "Preview · " + selected.part_number + " · Rev " + rev(selected),
          [
            ["Part name", selected.name],
            ["Configuration", v.label],
            ["Dimensions", v.dimensions],
            ["Material", v.material],
            ["Finish", v.finish],
            [
              "Modified from",
              v.original &&
                v.original.part_number + " · Rev " + rev(v.original),
            ],
          ],
        ),
      );
      summary.append(openItem(selected, "Open " + selected.part_number));
      if (active && !state.librarySpace) {
        const change = node(
          "span",
          "Replace " + item.part_number + " with " + selected.part_number,
          "muted",
        );
        change.dataset.pageEdit = "";
        summary.append(
          change,
          button(
            "Use " + selected.part_number + " here",
            () => replace(selected),
            { variant: "primary", small: true },
          ),
        );
      }
    }
    if (undo && !previewing)
      summary.append(
        button("Undo change", () => replace(undo, true), { small: true }),
      );
    if (previewing)
      summary.append(
        readControl(
          button(
            "Back to " + current.part_number,
            () => {
              selected = current;
              draw(true);
            },
            { small: true, variant: "quiet" },
          ),
        ),
      );
    if (summary.childElementCount) panel.append(summary);
    panel.append(warning);
    if (focus)
      panel
        .querySelector('[aria-pressed="true"]')
        ?.focus({ preventScroll: true });
  }
  draw();
}
