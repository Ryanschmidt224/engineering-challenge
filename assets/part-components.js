import { componentPanel, componentUses } from "./component-uses.js";
import { addComponent } from "./project-library-picker.js";
import { configurationSection, buildSummary } from "./assembly-section.js";
import { componentTree } from "./component-tree.js";
import {
  loadOrganization,
  organizationKey,
  saveOrganization,
} from "./part-organization.js";
import { featureVisibility } from "./feature-visibility.js";
import { node } from "./workshop-ui.js";
import { button, section } from "./ui.js";
import { readControl } from "./part-page-mode.js";

function membership(item) {
  const { root: panel, body: area } = section({
    title: "Collections & stock",
    role: "collections-stock",
  });
  area.classList.add("project-stack");
  let busy = false,
    done = false;
  panel.ontoggle = async () => {
    if (!panel.open || done || busy) return;
    busy = true;
    area.replaceChildren(node("span", "Loading…", "muted"));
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
      const actions = node("div", "", "ui-actions");
      actions.append(save, directory, status);
      area.append(actions);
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
  const groups = componentUses(state.libraryItems, source);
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
    if (item.fields.assemblyBuild) container.append(buildSummary(ctx, item));
    else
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
    if (item.fields.assemblyConfig)
      container.append(
        node(
          "p",
          "Configuration template · The tree shows all alternatives. Build or stock a numbered configuration.",
          "assembly-note",
        ),
      );
    if (kids.length || groups.length)
      container.append(componentTree(ctx, item, occ, source, groups));
    if (
      !item.fields.assemblyBuild &&
      (item.fields.assemblyConfig ||
        kids.some((k) => {
          const child = state.items.find((i) => i.id === k.item_id);
          return child?.kind === "part" && !child.is_tool;
        }))
    )
      container.append(configurationSection(ctx, item, occ));
  } else if (groups.length)
    container.append(componentPanel(source, groups, 0).root);
  container.append(membership(source));
}
