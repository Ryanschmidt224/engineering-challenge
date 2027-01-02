import { collectionPicker } from "./collection-picker.js";
import { node } from "./workshop-ui.js";
import { action, form, save } from "./prototype-queue.js";
import { itemIcon } from "./item-icon.js";
import { contextMenu } from "./context-menu.js";
import { designRows } from "./development-rows.js";

function manage(data, draw) {
  const dialog = node("dialog", "", "dev-dialog");
  dialog.setAttribute("aria-label", "Manage developments");
  dialog.append(node("h2", "Manage developments"));
  for (const space of data.spaces) {
    const row = node("div", "", "dev-row");
    row.append(
      action(space.name, () => {
        dialog.close();
        draw(data, space.id);
      }),
      node("small", "Dev " + (space.dev || 1)),
    );
    // Standalone names belong to the part and use its usual revision process.
    if (space.collection && data.edit)
      row.append(
        action("Rename", () => {
          dialog.close();
          form(
            "Rename development",
            [["name", "Name", space.name]],
            "Save",
            async ({ name }) => {
              const next = await save(data, space, {
                action: "renameCollection",
                name,
              });
              draw(next, space.id);
            },
          );
        }),
      );
    dialog.append(row);
  }
  dialog.append(action("Done", () => dialog.close()));
  document.body.append(dialog);
  dialog.onclose = () => dialog.remove();
  dialog.showModal();
}

// Keep the design commands outside the table so switching columns and layouts
// never discards a revision, a release choice or an open order.
export function designPicker(
  picker,
  title,
  group,
  tools,
  tabs,
  { data, w, draw, createActions, additions },
) {
  document.getElementById("dw-add")?.remove();
  const trigger = action("", null);
  trigger.append(node("span", title));
  trigger.title = title;
  trigger.classList.add("dw-current", "collection-title");
  picker.replaceChildren(trigger);
  const lifecycle = () => import("./development-lifecycle.js");
  const entries = [
    action("Archived developments", async () =>
      (await lifecycle()).registry(data, draw, false),
    ),
    action("Retired part numbers", async () =>
      (await lifecycle()).registry(data, draw, true),
    ),
  ];
  if (w)
    createActions.push(action("Manage developments", () => manage(data, draw)));
  for (const entry of createActions)
    entry.prepend(
      itemIcon(entry.textContent.startsWith("New") ? "add" : "folder"),
    );
  collectionPicker({
    host: picker,
    trigger,
    group: w && "dev-" + w.id,
    development: data,
    account: data.owner,
    owners: new Map(data.people.map((p) => [p.id, p])),
    choose: (id) => draw(data, id),
    actions: createActions,
  });
  const actions = node("div", "", "parts-collection-actions");
  function menu(title, ...sections) {
    const button = action(title, null);
    const sheet = node("div", "", "dw-picker");
    sheet.popover = "auto";
    sheet.append(...sections);
    sheet.onbeforetoggle = (event) => {
      if (event.newState !== "open") return;
      for (const entry of sheet.querySelectorAll("button")) {
        if (entry.querySelector("svg")) continue;
        const label = entry.firstChild.textContent;
        const kind =
          {
            "Prototype orders": "orders",
            "Release history": "book",
            "Development history": "book",
            "Edit names": "document",
            "New development revision": "development",
            "New component": "add",
            "Reserve more parts": "inventory",
            "Archived developments": "folder",
            "Retired part numbers": "book",
            "Archive development": "inventory",
            Duplicate: "resources",
            "Release selected parts": "inventory",
            "Release design": "inventory",
          }[label] || "part";
        entry.prepend(itemIcon(kind));
      }
    };
    button.popoverTargetElement = sheet;
    sheet.addEventListener("click", (e) => {
      if (e.target.closest("button") && sheet.isConnected) sheet.hidePopover();
    });
    actions.append(button, sheet);
    return button;
  }
  if (!group) {
    const records = node("div", "", "dw-commands");
    records.append(...entries);
    picker.append(actions);
    menu("More", records);
    return;
  }
  const revision = group.querySelector("select");
  // The selected revision stays compact. Other options retain their status.
  revision.title = revision.selectedOptions[0].text;
  revision.selectedOptions[0].label = "Dev " + revision.value;
  const count =
    w.history?.find((h) => h.dev === Number(revision.value))?.items.length ??
    w.items.length;
  picker.append(
    revision,
    node("span", count + (count === 1 ? " part" : " parts"), "muted"),
    actions,
  );
  if (additions) {
    const add = menu("Add parts", additions);
    add.classList.add("ui-button--primary");
    add.prepend(itemIcon("add"));
    add.id = "dw-add";
    document.getElementById("items-criteria").before(add);
  }
  const history = node("div", "", "dw-commands");
  history.append(...entries);
  const decisions = node("div", "", "dw-commands");
  const open = async (mode) =>
    (await lifecycle()).decision(data, w, draw, mode);
  if (w.decision) {
    const title = "Review " + w.decision.mode + " request";
    decisions.append(action(title, () => open(w.decision.mode)));
    picker.append(action(title, () => open(w.decision.mode)));
    const url = new URL(location.href);
    if (url.searchParams.get("decision") === w.decision.id) {
      url.searchParams.delete("decision");
      window.history.replaceState(window.history.state, "", url);
      void open(w.decision.mode);
    }
  } else if (data.edit) {
    const del = action("Delete development", () => open("delete"));
    del.classList.add("life-delete");
    del.prepend(
      itemIcon(null, "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"),
    );
    decisions.append(
      action("Archive development", () => open("archive")),
      del,
    );
  }
  menu("More", tabs, history, decisions, tools, group);
}

function commandMenu(button, choices, label) {
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-label", label);
  button.onclick = () =>
    contextMenu(
      button,
      null,
      choices.map((c) => ({ label: c.textContent, run: () => c.click() })),
      { label, alignEnd: true },
    );
}

export function designTable({
  space,
  past,
  library,
  controls,
  notice,
  selection,
}) {
  const find = (id) => document.getElementById(id);
  const items = space
    ? designRows(space, past, library, (p, published) => {
        const commands = controls(p, published);
        if (!commands.length) return {};
        const actions = node("button", "", "item-add");
        actions.type = "button";
        actions.append(itemIcon("add"));
        commandMenu(
          actions,
          commands,
          "Actions for " + (p.details?.part_number || p.id),
        );
        const order = commands.find(
          (c) => c.textContent === "+ Prototype order",
        );
        return {
          actions,
          open: () => commands[0].click(),
          prototypeOrder: order && (() => order.click()),
        };
      })
    : [];
  const create = find("new-item");
  create.hidden = true;
  const assemblies = find("items-assemblies");
  assemblies.replaceChildren();
  if (space && !space.collection && items.length > 1)
    assemblies.append(new Option(space.name, "development:" + space.id));
  assemblies.hidden = !assemblies.childElementCount;
  find("items-projects").hidden = true;
  for (const c of document.querySelectorAll(
    ".items-panel .ui-directory-toolbar :is(input,select,button)",
  ))
    c.disabled = false;
  const url = new URL(location.href);
  const focus = url.searchParams.get("draft");
  if (focus) {
    url.searchParams.delete("draft");
    const part = items.find((x) => x.development.id === focus);
    if (part && !part.development.open)
      url.searchParams.set("q", part.part_number);
    history.replaceState(history.state, "", url);
    if (part?.development.open) part.development.open();
    else if (!part)
      notice.textContent = "This part is no longer in the design.";
  }
  return {
    items,
    render(rows, ctx) {
      find("items-count").textContent =
        rows.length + (rows.length === 1 ? " part" : " parts");
      find("items-empty").hidden = !!rows.length;
      find("items-empty").textContent = items.length
        ? "No parts match this search."
        : space
          ? "No parts in this revision."
          : "Open the collection selector to start a development.";
      find("items-fit").hidden = find("items-sizing-note").hidden =
        ctx.view.tiles;
      ctx.bulk.updateDevelopment(rows, selection);
      ctx.table(rows, {
        ...ctx,
        readOnly: true,
        expanded: false,
        people: [],
      });
    },
  };
}
