import { addComponent } from "./project-library-picker.js";
import { componentTree } from "./component-tree.js";
import {
  loadOrganization,
  organizationKey,
  saveOrganization,
} from "./part-organization.js";
import { featureVisibility } from "./feature-visibility.js";
import { node } from "./workshop-ui.js";
import { button } from "./ui.js";
import { readControl } from "./part-page-mode.js";

function membership(item) {
  const panel = node("details", "", "ui-section");
  const summary = node("summary", "Collections & stock");
  panel.append(summary);
  let busy = false,
    done = false;
  panel.ontoggle = async () => {
    if (!panel.open || done || busy) return;
    busy = true;
    const area = node("div", "", "project-stack");
    area.append(node("span", "Loading…", "muted"));
    panel.replaceChildren(summary, area);
    try {
      const data = await loadOrganization(),
        key = organizationKey(item);
      if (!panel.isConnected) return;
      area.replaceChildren();
      const mark = (label, list) => {
        const box = node("input"),
          row = node("label", "", "ui-actions");
        box.type = "checkbox";
        box.checked = list.includes(key);
        box.onchange = () => {
          if (box.checked) list.push(key);
          else list.splice(list.indexOf(key), 1);
        };
        row.append(readControl(box), node("span", label));
        area.append(row);
      };
      mark("Pinned", data.pinned);
      if (item.kind === "part" && featureVisibility().inventory) {
        mark("Common stock", data.commonStock);
        area.append(
          node(
            "small",
            "Set reorder quantities and automation in Inventory. This checkbox alone never places an order.",
            "muted",
          ),
        );
      }
      for (const group of data.collections) mark(group.name, group.partIds);
      const status = node("span", "", "muted");
      status.setAttribute("role", "status");
      const save = readControl(
        button(
          "Save memberships",
          async () => {
            save.disabled = true;
            try {
              const result = await saveOrganization(data);
              data.revision = result.revision;
              status.textContent = "Memberships saved.";
            } catch (error) {
              status.textContent = error.message;
            } finally {
              save.disabled = false;
            }
          },
          { small: true },
        ),
      );
      area.onchange = () => {
        status.textContent = "Unsaved changes";
      };
      const directory = node("a", "Manage collections");
      directory.href = "/items.html";
      area.append(save, directory, status);
      done = true;
    } catch (error) {
      area.replaceChildren(node("p", error.message, "error"));
    } finally {
      busy = false;
    }
  };
  return panel;
}

export function appendPartComponents(container, ctx, item, occ, reference) {
  const state = ctx.client.state,
    source = reference.source;
  if (
    !source ||
    source.archived ||
    source.detached ||
    reference.pin ||
    !occ.id ||
    occ.removed_at != null
  )
    return;
  const parent =
    item.kind === "part" &&
    !item.is_tool &&
    !item.fields.variant &&
    !state.selections.some((s) => s.id === item.id);
  if (parent && !state.project.archived_at) {
    const kids = state.occurrences.filter(
      (o) => o.parent_id === occ.id && !o.removed_at,
    );
    const actions = node("div", "", "ui-actions");
    // Keep the original parent selected when a child is saved. An assembly
    // opened via Parts can live in the same storage space as unrelated parts.
    const back = () => ctx.refresh();
    const add = readControl(
      button(
        "Add component",
        () => addComponent({ ...ctx, navigate: back }, { parentId: occ.id }),
        { small: true },
      ),
    );
    actions.append(
      add,
      node(
        "span",
        kids.length
          ? kids.length + " component lines per assembly"
          : "Add the first component to make this part an assembly. Its number stays the same.",
        "muted",
      ),
    );
    container.append(actions);
    if (kids.length) container.append(componentTree(ctx, item, occ));
    const uses = source.uses.filter((u) => u.occurrenceId !== occ.id);
    if (uses.length)
      container.append(
        node(
          "small",
          "Shared part. Review Where used before changing the draft. Existing releases keep their saved components.",
          "muted",
        ),
      );
  }
  container.append(membership(source));
}
