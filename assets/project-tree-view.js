import { button } from "./ui.js";
import { projectAttention } from "./project-attention.js";
import { beginActivity } from "./activity-feedback.js";
import { unusedProjectDeleteControl } from "./project-unused-delete.js";
import { itemIcon } from "./item-icon.js";
import { itemTypeLabel, systemLabel } from "./system-labels.js";
import { projectLabel } from "./project-identity.js";
import { partNumberSeparator, partLabel } from "./project-presentation.js";
import { summaryAssembly } from "./project-root-view.js";
import { addComponent } from "./project-library-picker.js";
import { projectTreeSearch } from "./project-tree-search.js";
import { treeDropPlan } from "./project-tree-drag.js";
import { projectTree, MAX_SUBTREE } from "./project-tree-model.js";
import { node, listCard } from "./workshop-ui.js";
import {
  duplicatePart,
  editItem,
  moveSelectedPlacements,
  placementEditor,
} from "./project-editors.js";
import { partHistoryPrompt } from "./project-part-history.js";
import { assemblyOptions, selectionAction } from "./assembly-choices.js";
import { contextMenu } from "./context-menu.js";
const nameOrder = new Intl.Collator(undefined, {
  sensitivity: "base",
  numeric: true,
});
let addHintShown = false;
export function updateTreeStatusMark(mark, status) {
  if (!mark) return;
  const complete = status === "complete";
  mark.textContent = complete ? "✓" : "";
  mark.classList.toggle("ui-status-mark--complete", complete);
  mark.setAttribute("aria-label", systemLabel(status));
}

function addWithHint(ctx, run) {
  run();
  let seen = addHintShown;
  try {
    seen ||= localStorage.getItem("bs-tree-add-hint") === "1";
  } catch {}
  if (seen) return;
  addHintShown = true;
  try {
    localStorage.setItem("bs-tree-add-hint", "1");
  } catch {}
  const hint = node("div", "", "ui-inline-tip"),
    text = node(
      "span",
      "Tip: right-click the project or an assembly in the feature tree to add items there. New part also works with a keyboard or touch.",
    );
  hint.setAttribute("role", "tooltip");
  hint.append(
    text,
    button("Got it", () => hint.remove(), { variant: "quiet", small: true }),
  );
  ctx.dialog.querySelector("form")?.prepend(hint);
}
export async function archivePlacement(ctx, item, trigger) {
  trigger.disabled = true;
  try {
    const preview = await ctx.client.request(
      "/" +
        ctx.projectId +
        "/occurrences/" +
        ctx.occurrenceId +
        "/archive-preview",
    );
    const form = partHistoryPrompt(ctx, item, trigger, {
        archive: true,
        expectedRevision: preview.revision,
      }),
      area = node("div");
    area.append(
      node(
        "p",
        "Archive " +
          preview.members.length +
          " placement" +
          (preview.members.length === 1 ? "" : "s") +
          ". The item stays in Items for future use. Preview limit: " +
          MAX_SUBTREE +
          " placements per Archive action. Earlier archived children stay archived when this group is restored. No part revision is created.",
      ),
    );
    if (preview.sharedPlacements)
      area.append(
        node(
          "p",
          "Other placements of " +
            preview.sharedPlacements +
            " shared part" +
            (preview.sharedPlacements === 1 ? "" : "s") +
            " remain active.",
        ),
      );
    const list = node("ul");
    for (const member of preview.members)
      list.append(
        node(
          "li",
          partLabel(member, member.path.map((row) => row.name).join(" / ")),
        ),
      );
    area.append(list);
    form.body.prepend(area);
  } catch (error) {
    ctx.notify(error.message);
  } finally {
    trigger.disabled = false;
  }
}
export function renderProjectTree(
  ctx,
  { selectedOccurrence, summarySelected = false, collapsed = new Set() },
) {
  const state = ctx.client.state,
    tree = projectTree(state.items, state.occurrences),
    nav = node("nav", "", "project-tree"),
    attention = projectAttention(ctx, tree);
  nav.setAttribute("aria-label", "Feature tree");
  nav.dataset.projectId = ctx.projectId;
  const assembly = summaryAssembly(tree),
    newPartParent = assembly?.occurrence.id ?? null;
  const componentAction = (parentId) => ({
    label: "Add component",
    run: () => addComponent(ctx, { parentId }),
  });
  const addActions = (parentId) => [
    {
      label: "Add Part",
      run: () =>
        addWithHint(ctx, () => editItem(ctx, null, null, { parentId })),
    },
    {
      label: "Add subassembly",
      run: () =>
        addWithHint(ctx, () =>
          editItem(ctx, null, null, { assembly: true, parentId }),
        ),
    },
  ];
  const assemblyBOM = (occurrence) => ({
    label: "Open subassembly BOM",
    run: () =>
      ctx.navigate(ctx.projectId, occurrence.item_id, "bom", occurrence.id),
  });
  const header = node("div", "", "project-tree-header");
  const heading = node("div", "", "project-tree-heading-row");
  heading.append(node("h2", "Feature tree", "project-tree-heading"));
  if (attention.header) heading.append(attention.header);
  header.append(heading);
  const add = button(
    "New part",
    () =>
      addWithHint(ctx, () =>
        editItem(ctx, null, null, { parentId: newPartParent }),
      ),
    { variant: "quiet", small: true },
  );
  heading.append(
    add,
    button("Add component", componentAction(newPartParent).run, {
      small: true,
    }),
  );
  const selectedIds = new Set(),
    checkboxes = new Map(),
    rows = new Map(),
    expanders = new Map(),
    selection = node("div", "", "project-tree-selection-tools"),
    selectionCount = node("span"),
    moveSelected = button(
      "Move selected",
      () => moveSelectedPlacements(ctx, [...selectedIds]),
      { small: true },
    );
  selection.hidden = true;
  selectionCount.setAttribute("aria-live", "polite");
  selection.append(
    selectionCount,
    moveSelected,
    button("Clear selection", () => clearSelection(true), {
      variant: "quiet",
      small: true,
    }),
  );
  let anchor = selectedOccurrence;
  function syncSelection() {
    selection.hidden = selectedIds.size === 0;
    selectionCount.textContent = selectedIds.size + " selected";
    for (const [id, input] of checkboxes) {
      input.hidden = selection.hidden;
      input.checked = selectedIds.has(id);
    }
  }
  function clearSelection(restoreFocus = false) {
    const previous = rows.get(anchor);
    selectedIds.clear();
    anchor = selectedOccurrence;
    syncSelection();
    if (restoreFocus) (previous || add).focus({ preventScroll: true });
  }
  nav.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && selectedIds.size) {
      event.preventDefault();
      clearSelection(true);
    }
  });
  function setSelected(id, checked) {
    anchor = id;
    if (checked) selectedIds.add(id);
    else selectedIds.delete(id);
    if (!selectedIds.size) clearSelection(true);
    else syncSelection();
  }
  function selectRange(id, keepSelection) {
    const visible = [...nav.querySelectorAll("[data-occurrence-id]")]
        .filter((row) => !row.closest("[hidden]"))
        .map((row) => row.dataset.occurrenceId),
      end = visible.indexOf(id),
      anchorIndex = visible.indexOf(anchor),
      start = anchorIndex < 0 ? end : anchorIndex;
    if (anchorIndex < 0) anchor = id;
    if (!keepSelection) selectedIds.clear();
    for (const selected of visible.slice(
      Math.min(start, end),
      Math.max(start, end) + 1,
    ))
      selectedIds.add(selected);
    syncSelection();
  }
  header.append(selection);
  nav.append(header);
  let dragging = null,
    busy = false,
    latestDrop = null;
  const planDrop = (id, position) => {
    if (latestDrop?.id === id && latestDrop.position === position) {
      if (latestDrop.error) throw latestDrop.error;
      return latestDrop.plan;
    }
    latestDrop = { id, position };
    try {
      latestDrop.plan = treeDropPlan(tree, dragging, id, position);
      return latestDrop.plan;
    } catch (error) {
      latestDrop.error = error;
      throw error;
    }
  };
  const clearDrop = () => {
    for (const row of nav.querySelectorAll("[data-drop-position]"))
      delete row.dataset.dropPosition;
  };
  function dropTarget(row, id, assembly = false) {
    // Aiming between two labels often lands in the gap beside their buttons.
    // Hit-test the whole line but draw the marker on the indented part card.
    const line = row.parentElement;
    const position = (event) => {
      if (!id) return "inside";
      // A wrapped assembly can straddle the tree's scroll boundary. Keep
      // the center drop zone on the part of its row the user can see.
      const box = line.getBoundingClientRect(),
        viewport = nav.getBoundingClientRect(),
        top = Math.max(box.top, viewport.top + nav.clientTop, 0),
        bottom = Math.min(
          box.bottom,
          viewport.top + nav.clientTop + nav.clientHeight,
          window.innerHeight,
        ),
        ratio = (event.clientY - top) / Math.max(1, bottom - top);
      return assembly && ratio > 0.25 && ratio < 0.75
        ? "inside"
        : ratio < 0.5
          ? "before"
          : "after";
    };
    line.ondragover = (event) => {
      if (
        busy ||
        !dragging ||
        ![...event.dataTransfer.types].includes("application/x-bs-placement")
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      clearDrop();
      const targetPosition = position(event);
      try {
        if (planDrop(id, targetPosition)) {
          row.dataset.dropPosition = targetPosition;
          event.dataTransfer.dropEffect = "move";
        } else event.dataTransfer.dropEffect = "none";
      } catch {
        event.dataTransfer.dropEffect = "none";
      }
    };
    line.ondragleave = (event) => {
      if (!line.contains(event.relatedTarget)) delete row.dataset.dropPosition;
    };
    line.ondrop = async (event) => {
      if (busy || !dragging) return;
      event.preventDefault();
      event.stopPropagation();
      const source = dragging;
      clearDrop();
      let finishActivity;
      try {
        const plan = planDrop(id, position(event));
        if (!plan) return;
        busy = true;
        nav.setAttribute("aria-busy", "true");
        finishActivity = beginActivity(nav, "Saving feature tree…");
        const moved = await ctx.client.write(
          ctx.projectId,
          plan.path,
          plan.method,
          plan.data,
        );
        if (plan.data.parentId) collapsed.delete(plan.data.parentId);
        await ctx.refresh();
        const previous = tree.placements.get(source);
        const undoMove = moved.moveId
          ? {
              path: "/occurrences/undo-move",
              method: "POST",
              data: { moveId: moved.moveId },
            }
          : plan.method === "PATCH"
            ? {
                path: plan.path,
                method: "PATCH",
                data: {
                  parentId: previous.parent_id || null,
                  sortOrder: previous.sort_order,
                },
              }
            : null;
        if (undoMove) {
          const undo = button("Undo move", async () => {
            undo.disabled = true;
            try {
              await ctx.client.write(
                ctx.projectId,
                undoMove.path,
                undoMove.method,
                undoMove.data,
                moved.revision,
              );
              await ctx.refresh();
              ctx.notify("Move undone.");
            } catch (error) {
              ctx.notify(error.message);
            }
          });
          ctx.notify("Feature tree saved.", undo);
        } else ctx.notify("Feature tree saved.");
      } catch (error) {
        ctx.notify(error.message);
      } finally {
        finishActivity?.();
        dragging = null;
        latestDrop = null;
        busy = false;
        nav.removeAttribute("aria-busy");
      }
    };
  }
  nav.oncontextmenu = (event) => {
    if (event.target.closest("button,input,label,summary")) return;
    event.preventDefault();
    contextMenu(add, event, rootActions());
  };

  const rootActions = () => [
    componentAction(newPartParent),
    ...addActions(null),
    sortAction(null),
    ...(assembly
      ? [
          {
            label: "Open assembly details",
            run: () =>
              ctx.navigate(
                ctx.projectId,
                assembly.item.id,
                "part",
                assembly.occurrence.id,
              ),
          },
          assemblyBOM(assembly.occurrence),
        ]
      : []),
  ];
  const root = listCard("", () => ctx.navigate(ctx.projectId)),
    rootMore = button("⋯", () => contextMenu(rootMore, null, rootActions()), {
      variant: "quiet",
      small: true,
    });
  root.classList.add("project-tree-root");
  root.setAttribute("aria-label", "Open project details");
  function selectCurrent(id, projectSelected) {
    search.clear();
    rows.get(selectedOccurrence)?.setAttribute("aria-current", "false");
    selectedOccurrence = id;
    anchor = id;
    if (selectedIds.size) clearSelection();
    root.setAttribute("aria-current", String(projectSelected));
    rows.get(id)?.setAttribute("aria-current", "true");
  }
  nav.bsSelectCurrent = selectCurrent;
  root.append(
    node("strong", projectLabel(state.project)),
    node("span", "Project details", "project-tree-root-caption"),
  );
  rootMore.setAttribute("aria-label", "Project tree actions");
  const rootRow = node("div", "", "project-tree-row");
  const rootFlag = attention.projectFlag(null);
  if (rootFlag) rootRow.append(rootFlag);
  rootRow.append(root, rootMore);
  nav.append(rootRow);
  dropTarget(root, null, true);
  root.oncontextmenu = (event) => {
    event.preventDefault();
    event.stopPropagation();
    contextMenu(rootMore, event, rootActions());
  };
  root.onkeydown = (event) => {
    if (
      event.key === "ContextMenu" ||
      (event.key === "F10" && event.shiftKey)
    ) {
      event.preventDefault();
      contextMenu(rootMore, null, rootActions());
    }
  };

  async function reorder(ids, previous = null) {
    if (busy) return;
    busy = true;
    const finish = beginActivity(nav, "Saving feature tree…");
    const save = (order, revision) =>
      ctx.client.write(
        ctx.projectId,
        "/occurrences/" + ids[0] + "/reorder",
        "POST",
        { ids: order },
        revision,
      );
    try {
      const saved = await save(ids);
      await ctx.refresh();
      if (previous) {
        const undo = button("Undo sort", async () => {
          undo.disabled = true;
          try {
            await save(previous, saved.revision);
            await ctx.refresh();
            ctx.notify("Sort undone.");
          } catch (error) {
            ctx.notify(error.message);
          }
        });
        ctx.notify("Sorted this level alphabetically.", undo);
      }
    } catch (error) {
      ctx.notify(error.message);
    } finally {
      finish();
      busy = false;
    }
  }
  function sortAction(parentId) {
    const children = (tree.children.get(parentId) || []).filter(tree.active);
    const previous = children.map((row) => row.id);
    const ids = children
      .sort((a, b) => {
        const left = tree.definitions.get(a.item_id);
        const right = tree.definitions.get(b.item_id);
        return (
          nameOrder.compare(
            left.short_name || left.name,
            right.short_name || right.name,
          ) || nameOrder.compare(left.part_number, right.part_number)
        );
      })
      .map((row) => row.id);
    const sorted = ids.every((id, index) => previous[index] === id);
    return {
      label: "Sort alphabetically",
      disabled: busy || sorted,
      title:
        ids.length < 2
          ? "At least two items are needed to sort this level."
          : sorted
            ? "This level is already in alphabetical order."
            : "Sort this level by name, leaving nested contents in their current order.",
      run: () => reorder(ids, previous),
    };
  }
  function move(siblings, index, delta) {
    const ids = siblings.map((row) => row.id);
    [ids[index], ids[index + delta]] = [ids[index + delta], ids[index]];
    return reorder(ids);
  }
  function children(parentId, host) {
    const list = node("ul", "", "project-tree-children");
    for (const occurrence of tree.children.get(parentId) || []) {
      // Old backups may retain a hidden flag. Only archived placements leave the tree.
      if (!tree.active(occurrence)) continue;
      const item = tree.definitions.get(occurrence.item_id),
        local = { ...ctx, itemId: item.id, occurrenceId: occurrence.id },
        holder = node("li"),
        row = listCard("", (event) => {
          if (event.shiftKey)
            selectRange(occurrence.id, event.ctrlKey || event.metaKey);
          else if (selectedIds.size || event.ctrlKey || event.metaKey) {
            setSelected(occurrence.id, !selectedIds.has(occurrence.id));
          } else {
            anchor = occurrence.id;
            ctx.navigate(ctx.projectId, item.id, "part", occurrence.id);
          }
        }),
        title = node("strong"),
        flag = attention.itemFlag(item, occurrence),
        mark = node("span", "", "ui-status-mark");
      updateTreeStatusMark(mark, occurrence.build_status);
      if (!flag) title.append(mark);
      if (item.is_tool || item.kind === "document" || item.kind === "code") {
        const icon = itemIcon(item.is_tool ? "tool" : item.kind);
        icon.classList.add("project-tree-icon");
        icon.removeAttribute("aria-hidden");
        icon.setAttribute("role", "img");
        icon.setAttribute("aria-label", itemTypeLabel(item));
        title.append(icon);
        row.title = itemTypeLabel(item) + " · " + item.name;
      }
      title.append(
        node("span", item.part_number, "project-tree-number"),
        document.createTextNode(partNumberSeparator),
        node(
          "span",
          (item.short_name || item.name) +
            (item.kind !== "code" && occurrence.quantity > 1
              ? " (" + occurrence.quantity + ")"
              : ""),
          "project-tree-name",
        ),
      );
      row.append(title);
      if (
        item.kind === "part" &&
        !item.is_assembly &&
        item.short_name &&
        item.name !== item.short_name
      ) {
        const specific = node("span", item.name, "project-tree-specific-name");
        specific.title = item.name;
        row.classList.add("project-tree-part-names");
        row.append(specific);
      }
      row.setAttribute("aria-current", "false");
      rows.set(occurrence.id, row);
      row.dataset.occurrenceId = occurrence.id;
      const more = button("⋯", () => menu(), { variant: "quiet", small: true });
      more.setAttribute("aria-label", "Actions for " + item.name);
      more.setAttribute("aria-haspopup", "menu");
      const siblings = (tree.children.get(parentId) || []).filter(tree.active),
        index = siblings.findIndex((row) => row.id === occurrence.id);
      let archiveTooLarge = false;
      try {
        tree.subtree(occurrence.id);
      } catch {
        archiveTooLarge = true;
      }
      const deletion = unusedProjectDeleteControl(local, {
        path: "/occurrences/" + occurrence.id,
        title: item.name,
        label: item.is_assembly ? "Delete subassembly" : "Delete part",
        placement: true,
      });
      const options = assemblyOptions(state, tree, item, occurrence);
      const menu = (event) =>
        contextMenu(more, event, [
          ...(options
            ? [selectionAction(ctx, item, occurrence, options, line, more)]
            : []),
          ...(item.kind === "part" &&
          !item.is_tool &&
          !item.fields?.variant &&
          !item.fields?.assemblyBuild &&
          !state.selections?.some((selection) => selection.id === item.id) &&
          !state.libraryLinks?.some((link) => link.item_id === item.id)
            ? [componentAction(occurrence.id)]
            : []),
          ...addActions(item.is_assembly ? occurrence.id : parentId),
          ...(item.is_assembly
            ? [sortAction(occurrence.id), assemblyBOM(occurrence)]
            : state.libraryLinks?.some((link) => link.item_id === item.id)
              ? []
              : [
                  {
                    label: "Duplicate part",
                    run: () => duplicatePart(local, item, occurrence),
                  },
                ]),
          {
            label: selectedIds.has(occurrence.id) ? "Deselect" : "Select",
            run: () => {
              setSelected(occurrence.id, !selectedIds.has(occurrence.id));
              row.focus({ preventScroll: true });
            },
          },
          {
            label: "Move placement",
            run: () => placementEditor(local, { occurrence }),
          },
          ...(index > 0
            ? [{ label: "Move up", run: () => move(siblings, index, -1) }]
            : []),
          ...(index < siblings.length - 1
            ? [{ label: "Move down", run: () => move(siblings, index, 1) }]
            : []),
          {
            label: archiveTooLarge
              ? "Archive subassembly (over " + MAX_SUBTREE + " placements)"
              : item.is_assembly
                ? "Archive subassembly"
                : "Archive part",
            run: () =>
              archiveTooLarge
                ? ctx.notify(
                    "Preview Archive is limited to " +
                      MAX_SUBTREE +
                      " placements per action. Archive smaller child groups first; nothing has changed.",
                  )
                : archivePlacement(local, item, more),
          },
          {
            label: deletion.textContent,
            disabled: deletion.disabled,
            title: deletion.title,
            run: () => deletion.click(),
          },
        ]);
      row.draggable = true;
      row.title =
        partLabel(item) +
        "\nShift-click to select a range. Ctrl or ⌘-click to toggle an item. Drag to move or reorder. Right-click for actions.";
      row.ondragstart = (event) => {
        if (busy) {
          event.preventDefault();
          return;
        }
        if (selectedIds.size && !selectedIds.has(occurrence.id))
          clearSelection();
        dragging = selectedIds.size > 1 ? [...selectedIds] : occurrence.id;
        latestDrop = null;
        event.stopPropagation();
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("application/x-bs-placement", occurrence.id);
      };
      row.ondragend = () => {
        dragging = null;
        latestDrop = null;
        clearDrop();
      };
      row.oncontextmenu = (event) => {
        event.preventDefault();
        event.stopPropagation();
        menu(event);
      };
      row.onkeydown = (event) => {
        if (
          event.key === "ContextMenu" ||
          (event.key === "F10" && event.shiftKey)
        ) {
          event.preventDefault();
          menu();
        }
      };
      const line = node("div", "", "project-tree-row"),
        expander = node("span", "", "project-tree-expander");
      const select = node("input", "", "project-tree-select");
      select.type = "checkbox";
      select.hidden = true;
      select.setAttribute("aria-label", "Select " + partLabel(item));
      select.onchange = () => setSelected(occurrence.id, select.checked);
      checkboxes.set(occurrence.id, select);
      line.append(expander, select);
      if (flag) line.append(flag);
      line.append(row, more);
      dropTarget(row, occurrence.id, !!item.is_assembly);
      holder.append(line);
      if (item.is_assembly) {
        const descendants = children(occurrence.id, holder),
          toggle = button(
            collapsed.has(occurrence.id) ? "›" : "⌄",
            () => {
              descendants.hidden = !descendants.hidden;
              if (descendants.hidden) collapsed.add(occurrence.id);
              else collapsed.delete(occurrence.id);
              toggle.textContent = descendants.hidden ? "›" : "⌄";
              toggle.setAttribute("aria-expanded", String(!descendants.hidden));
              toggle.setAttribute(
                "aria-label",
                (descendants.hidden ? "Expand " : "Collapse ") + item.name,
              );
            },
            { variant: "quiet", small: true },
          );
        descendants.hidden = collapsed.has(occurrence.id);
        toggle.setAttribute(
          "aria-label",
          (descendants.hidden ? "Expand " : "Collapse ") + item.name,
        );
        toggle.setAttribute("aria-expanded", String(!descendants.hidden));
        expanders.set(occurrence.id, toggle);
        expander.append(toggle);
      }
      list.append(holder);
    }
    host.append(list);
    return list;
  }
  children(null, nav);
  const search = projectTreeSearch(tree, rows, (occurrence) => {
    for (const { id } of tree.path(occurrence).slice(0, -1)) {
      if (collapsed.has(id)) expanders.get(id)?.click();
    }
    const row = rows.get(occurrence.id);
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: "nearest" });
    ctx.navigate(ctx.projectId, occurrence.item_id, "part", occurrence.id);
  });
  header.insertBefore(search.element, selection);
  selectCurrent(selectedOccurrence, summarySelected);
  return nav;
}
