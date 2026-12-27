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
    title: "Collections",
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
      const checks = new Map();
      const mark = (label, list) => {
        const box = node("input"),
          row = node("label", "", "ui-actions");
        box.type = "checkbox";
        box.defaultChecked = list.includes(key);
        checks.set(box, list);
        row.append(readControl(box), node("span", label));
        area.append(row);
      };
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
            area.inert = true;
            try {
              // Keep the original order if a user checks a box and changes
              // their mind. Only apply outstanding changes when saving.
              for (const [box, list] of checks) {
                if (box.checked === list.includes(key)) continue;
                if (box.checked) list.push(key);
                else list.splice(list.indexOf(key), 1);
              }
              const result = await saveOrganization(data);
              data.revision = result.revision;
              for (const box of checks.keys()) box.defaultChecked = box.checked;
              cancel.hidden = true;
              panel.removeAttribute("data-unsaved-page-edit");
              panel.dispatchEvent(
                new CustomEvent("part-memberships-saved", {
                  bubbles: true,
                  detail: result,
                }),
              );
              status.textContent = "Memberships saved.";
            } catch (error) {
              status.textContent = error.message;
            } finally {
              save.disabled = false;
              area.inert = false;
            }
          },
          { small: true },
        ),
      );
      const cancel = readControl(
        button(
          "Cancel changes",
          () => {
            for (const box of checks.keys()) box.checked = box.defaultChecked;
            update();
          },
          { small: true },
        ),
      );
      function update() {
        const changed = [...checks.keys()].some(
          (box) => box.checked !== box.defaultChecked,
        );
        panel.toggleAttribute("data-unsaved-page-edit", changed);
        cancel.hidden = !changed;
        status.textContent = changed ? "Unsaved changes" : "";
      }
      area.onchange = update;
      update();
      const directory = node("a", "Manage collections");
      directory.href = "/items.html?collections=manage";
      const actions = node("div", "", "ui-actions");
      actions.append(save, cancel, directory, status);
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

export function partSections(ctx, item, occ, reference) {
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
    return {};
  // Both sections use the same editable source, even though the page places
  // assembly structure near the top and collection membership by the log.
  const container = document.createDocumentFragment();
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
    let add;
    if (item.fields.assemblyBuild) container.append(buildSummary(ctx, item));
    else {
      // Reopen the original parent after saving the new placement.
      const back = () => ctx.refresh();
      add = readControl(
        button(
          "Add component",
          () => addComponent({ ...ctx, navigate: back }, { parentId: occ.id }),
          { small: true },
        ),
      );
    }
    if (item.fields.assemblyConfig)
      container.append(
        node(
          "p",
          "Configuration template · The tree shows all alternatives. Build or stock a numbered configuration.",
          "assembly-note",
        ),
      );
    // A standalone part needs the same entry point for its first component
    // without building the entire workspace tree just to show an empty list.
    if (kids.length)
      container.append(componentTree(ctx, occ, source, groups, add));
    else if (add || groups.length)
      container.append(componentPanel(source, groups, 0, add).root);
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
  return { components: container, collections: membership(source) };
}
