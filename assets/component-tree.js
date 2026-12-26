import { node, field } from "./workshop-ui.js";
import { button, section } from "./ui.js";
import { partHref } from "./part-links.js";
import { readControl } from "./part-page-mode.js";
import { partLabel, revisionLetter } from "./project-presentation.js";
import { positionPicker, buildFor } from "./project-editors.js";
import { componentScope } from "./component-tree-model.js";

// Work with the same occurrence IDs as the full feature tree. Only the
// visible branch is editable here. The quantity on each line is per parent.
export function componentTree(ctx, item, occ) {
  const state = ctx.client.state;
  const scope = componentScope(state, occ.id);
  const root = scope.entries.get(occ.id);
  const panel = section({
    title: "Components",
    role: "components",
    count: root.children.length,
    countLabel: ["line", "lines"],
    open: !!root.children.length,
  });
  if (!root.children.length) {
    panel.body.append(node("p", "No components in this part.", "muted"));
    return panel.root;
  }
  const nav = node("nav", "", "component-tree");
  nav.setAttribute("aria-label", "Feature tree");
  panel.body.append(nav);
  const revision = state.project.revision;
  let busy = false,
    drag = null,
    editor = null,
    marker = null;
  function report(error) {
    ctx.notify(error.message);
  }
  async function save(plan, notice, undo = null) {
    if (busy || !plan) return;
    busy = true;
    nav.setAttribute("aria-busy", "true");
    try {
      const result = await ctx.client.write(
        ctx.projectId,
        plan.path,
        plan.method,
        plan.data,
        revision,
      );
      if ((await ctx.refresh()) === false)
        throw Error("Saved. Reopen the assembly to see the updated tree.");
      const restore = result.moveId
        ? {
            path: "/occurrences/undo-move",
            method: "POST",
            data: { moveId: result.moveId },
          }
        : undo;
      if (!restore) return ctx.notify(notice);
      const control = button("Undo move", async () => {
        control.disabled = true;
        try {
          await ctx.client.write(
            ctx.projectId,
            restore.path,
            restore.method,
            restore.data,
            result.revision,
          );
          await ctx.refresh();
          ctx.notify("Move undone.");
        } catch (error) {
          report(error);
        }
      });
      ctx.notify(notice, control);
    } catch (error) {
      report(error);
    } finally {
      busy = false;
      nav.removeAttribute("aria-busy");
    }
  }
  function clear() {
    if (marker) delete marker.dataset.gap;
    marker = null;
  }
  function dragRow(line, entry) {
    const id = entry.row.id;
    if (entry.editable) {
      line.draggable = true;
      line.ondragstart = (event) => {
        if (busy || editor) {
          event.preventDefault();
          return;
        }
        drag = id;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("application/x-bs-placement", id);
      };
      line.ondragend = () => {
        drag = null;
        clear();
      };
    }
    // Only accept drags begun here. A browser drop from another tab must
    // never resolve an external placement against the current workspace.
    function target(event) {
      const box = line.getBoundingClientRect();
      const ratio = (event.clientY - box.top) / box.height;
      const edge =
        entry === root || (entry.accepts && ratio > 0.25 && ratio < 0.75)
          ? "inside"
          : ratio < 0.5
            ? "before"
            : "after";
      return { edge, plan: scope.drop(drag, id, edge) };
    }
    line.ondragover = (event) => {
      if (!drag || busy) return;
      event.preventDefault();
      clear();
      event.dataTransfer.dropEffect = "none";
      try {
        const { edge, plan } = target(event);
        if (plan) {
          line.dataset.gap = edge;
          marker = line;
          event.dataTransfer.dropEffect = "move";
        }
      } catch {
        /* Crossing a read-only row while dragging is expected. */
      }
    };
    line.ondragleave = (event) => {
      if (marker === line && !line.contains(event.relatedTarget)) clear();
    };
    line.ondrop = (event) => {
      if (!drag || busy) return;
      event.preventDefault();
      try {
        const { plan } = target(event),
          source = scope.entries.get(drag).row;
        const undo =
          plan?.method === "PATCH"
            ? {
                path: plan.path,
                method: "PATCH",
                data: {
                  parentId: source.parent_id,
                  sortOrder: source.sort_order,
                },
              }
            : null;
        void save(plan, "Feature tree saved.", undo);
      } catch (error) {
        report(error);
      } finally {
        drag = null;
        clear();
      }
    };
  }
  async function confirmRemove(entry, close) {
    const id = entry.row.id,
      form = editor;
    try {
      const { detach, members } = scope.removal(id);
      const path = "/occurrences/" + id;
      const plan = detach
        ? {
            path: "/occurrences/move",
            method: "POST",
            data: { ids: [id], parentId: null },
          }
        : {
            path: path + "/archive",
            method: "POST",
            data: {
              entryDetails: {
                whatChanged:
                  "Removed " +
                  partLabel(entry.item) +
                  " from " +
                  partLabel(entry.parent.item) +
                  ".",
              },
            },
          };
      if (!detach) {
        const preview = await ctx.client.request(
          "/" + ctx.projectId + path + "/archive-preview",
        );
        if (editor !== form) return;
        if (
          preview.revision !== revision ||
          preview.members.length !== members.size ||
          preview.members.some((row) => !members.has(row.id))
        )
          throw Error(
            "The component list changed. Reopen this part before removing a component.",
          );
      }
      const question = node(
        "strong",
        "Remove " +
          partLabel(entry.item) +
          " from " +
          partLabel(entry.parent.item) +
          "?",
      );
      const help = detach
        ? "The original and its contents will stay in Parts as a standalone item."
        : "This archives " +
          members.size +
          " placement" +
          (members.size === 1 ? "" : "s") +
          " in this branch. The original parts stay available.";
      const actions = node("div", "", "ui-actions");
      actions.append(
        button("Cancel", close),
        button("Confirm removal", () => save(plan, "Component removed."), {
          variant: "danger",
        }),
      );
      form.replaceChildren(question, node("p", help), actions);
      actions.querySelector("button").focus();
    } catch (error) {
      report(error);
    }
  }
  function edit(entry, line, grip) {
    if (busy) return;
    if (editor) {
      editor.querySelector("select,input,button")?.focus();
      return;
    }
    const { row, item } = entry;
    let parentId = row.parent_id;
    const position = positionPicker(scope.tree, [row.id], scope.entries);
    position.useParent(parentId);
    const options = [];
    for (const target of scope.entries.values()) {
      if (!target.accepts) continue;
      try {
        scope.requireMove(row.id, target.row.id);
      } catch {
        continue;
      }
      const names = [];
      for (let n = target; n; n = n.parent) names.unshift(partLabel(n.item));
      options.push({ value: target.row.id, label: names.join(" / ") });
    }
    const parent = field(
      "Parent assembly",
      parentId,
      (value) => {
        parentId = value;
        position.useParent(value);
      },
      { options },
    );
    const build = buildFor(row);
    const qty = field(
      "Quantity per parent",
      row.quantity,
      (value) => {
        build.quantity = value;
      },
      { type: "number", required: true },
    );
    qty.querySelector("input").min = "0";
    const form = node("form", "", "component-tree-edit");
    editor = form;
    form.dataset.pageEdit = "";
    grip.setAttribute("aria-expanded", "true");
    function close() {
      if (busy) return;
      form.remove();
      grip.setAttribute("aria-expanded", "false");
      editor = null;
      grip.focus();
    }
    const actions = node("div", "", "ui-actions");
    actions.append(
      button("Save component", () => form.requestSubmit(), {
        variant: "primary",
      }),
      button("Cancel", close),
      button("Remove from assembly", () => confirmRemove(entry, close), {
        variant: "quiet",
      }),
    );
    form.append(
      node("strong", partLabel(item)),
      parent,
      position.host,
      qty,
      actions,
    );
    form.oninput = () => {
      form.dataset.unsavedPageEdit = "";
    };
    form.onkeydown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      try {
        scope.requireMove(row.id, parentId);
        void save(
          {
            path: "/occurrences/" + row.id,
            method: "PATCH",
            data: { parentId, build, ...position.selection() },
          },
          "Component saved.",
        );
      } catch (error) {
        report(error);
      }
    };
    line.after(form);
    parent.querySelector("select").focus();
  }
  function branch(entry) {
    const { row, item, children, source, pin } = entry;
    const holder = node("li"),
      line = node("div", "", "component-tree-line");
    line.dataset.componentId = row.id;
    const title = partLabel(item);
    const label = node(
      entry === root ? "strong" : source ? "a" : "span",
      title,
    );
    if (entry !== root && source) {
      label.href = partHref(source);
      label.draggable = false;
    }
    const list = node("ul");
    if (children.length) {
      const toggle = readControl(
        button(
          "⌄",
          () => {
            list.hidden = !list.hidden;
            toggle.textContent = list.hidden ? "›" : "⌄";
            toggle.setAttribute("aria-expanded", String(!list.hidden));
            toggle.setAttribute(
              "aria-label",
              (list.hidden ? "Expand " : "Collapse ") + title,
            );
          },
          { small: true, variant: "quiet" },
        ),
      );
      toggle.setAttribute("aria-expanded", "true");
      toggle.setAttribute("aria-label", "Collapse " + title);
      line.append(toggle);
    } else line.append(node("span"));
    line.append(label);
    if (pin) {
      const rev = revisionLetter(pin.release?.level || item.revision_level);
      line.append(node("small", rev ? "Rev " + rev : "Linked", "muted"));
    }
    if (entry !== root)
      line.append(
        node(
          "span",
          "× " + row.quantity + (row.unit === "pcs" ? "" : " " + row.unit),
        ),
      );
    if (entry.editable) {
      const grip = button("⠿", () => edit(entry, line, grip), {
        small: true,
        variant: "quiet",
      });
      grip.setAttribute("aria-expanded", "false");
      grip.setAttribute("aria-label", "Move or edit " + title);
      grip.title = "Move, change quantity or remove";
      grip.dataset.pageEdit = "";
      line.append(grip);
    }
    dragRow(line, entry);
    holder.append(line);
    if (children.length) {
      for (const child of children) list.append(branch(child));
      holder.append(list);
    }
    return holder;
  }
  const list = node("ul");
  list.append(branch(root));
  nav.append(list);
  return panel.root;
}
