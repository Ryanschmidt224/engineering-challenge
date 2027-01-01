import { node } from "./workshop-ui.js";
import { action } from "./prototype-queue.js";
import { itemIcon } from "./item-icon.js";
import { contextMenu } from "./context-menu.js";
import { designRows } from "./development-rows.js";

// Keep the design commands outside the table so switching columns and layouts
// never discards a revision, a release choice or an open order.
export function designPicker(picker, title, group, tools, tabs) {
  const trigger = action(title, null);
  trigger.classList.add("ui-button--quiet");
  const sheet = node("div", "", "dw-picker");
  sheet.popover = "auto";
  sheet.append(group, tools, tabs);
  trigger.popoverTargetElement = sheet;
  sheet.addEventListener("click", (e) => {
    if (e.target.closest("button") && sheet.isConnected) sheet.hidePopover();
  });
  picker.replaceChildren(trigger, sheet);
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
  createActions,
  bulkRelease,
  notice,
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
        return { actions, open: () => commands[0].click() };
      })
    : [];
  const create = find("new-item");
  create.hidden = !createActions.length;
  create.classList.add("dw-create");
  commandMenu(create, createActions, "New part");
  const assemblies = find("items-assemblies");
  assemblies.replaceChildren();
  if (space && !space.collection && items.length > 1)
    assemblies.append(new Option(space.name, "development:" + space.id));
  assemblies.hidden = !assemblies.childElementCount;
  find("items-projects").hidden = true;
  // The directory's production bulk operations cannot accept draft IDs. The
  // wizard remains responsible for selecting and confirming eligible releases.
  let bulk = find("dw-bulk");
  if (!bulk) {
    bulk = action("Bulk Select", null);
    bulk.id = "dw-bulk";
    find("items-columns").after(bulk);
  }
  bulk.hidden = !bulkRelease;
  bulk.onclick = bulkRelease;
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
          : "Choose New part to start a development or reserve numbers.";
      find("items-fit").hidden = find("items-sizing-note").hidden =
        ctx.view.tiles;
      ctx.table(rows, {
        ...ctx,
        readOnly: true,
        bulk: { active: false },
        expanded: false,
        people: [],
      });
    },
  };
}
