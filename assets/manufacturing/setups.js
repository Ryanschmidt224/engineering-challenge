import { node } from "../workshop-ui.js";
import { action, childCount, edit, field, labeled } from "./controls.js";
import { operationDetails } from "./details.js";
import { MAX_SETUPS } from "./model.js";
import { icon } from "./icons.js";

export function operationSetups(
  ctx,
  draft,
  operation,
  { entryDrafts, openSetups, onSetupsChange, refresh, setupActions },
) {
  const root = node("div", "", "mfg-setups");
  const setups = operation.setups || [];
  function render(focusId) {
    root.replaceChildren();
    setupActions.replaceChildren();
    for (const [index, setup] of setups.entries()) {
      const name = "Setup " + (index + 1);
      const section = node("details", "", "mfg-setup");
      section.open = openSetups.has(setup.id);
      section.addEventListener("toggle", () => {
        if (!section.isConnected) return;
        if (section.open) openSetups.add(setup.id);
        else openSetups.delete(setup.id);
      });
      const heading = node("summary");
      const title = node("strong", setup.title);
      heading.append(node("span", name, "mfg-setup-number"), title);
      const count = childCount(heading);
      const updateCount = () => count(setup.details.length);
      updateCount();
      const control = field(
        name + " name",
        setup.title,
        (value) => {
          setup.title = value;
          title.textContent = value;
          draft.save();
        },
        { max: 80 },
      );
      const details = operationDetails(ctx, draft, setup, {
        entryDrafts,
        onDetailsChange: updateCount,
        refresh,
      });
      const controls = edit(node("div", "", "mfg-setup-controls"));
      const remove = action("Remove setup", () => {
        if (entryDrafts.has(setup.id)) {
          ctx.notify("Finish or cancel this setup’s open detail first.");
          return;
        }
        const keep = action("Keep", () => {
          controls.replaceChildren(remove);
          remove.focus();
        });
        const confirm = action("Remove setup", () => {
          if (entryDrafts.has(setup.id)) return;
          setups.splice(setups.indexOf(setup), 1);
          entryDrafts.delete(setup.id);
          openSetups.delete(setup.id);
          draft.save();
          onSetupsChange();
          render();
          setupActions.querySelector(".mfg-add-setup")?.focus();
        });
        confirm.classList.add("mfg-remove");
        controls.replaceChildren(
          node("span", "Remove this setup and all its details?"),
          keep,
          confirm,
        );
        keep.focus();
      });
      controls.append(remove);
      section.append(
        heading,
        edit(labeled("Setup name", control)),
        details,
        controls,
      );
      root.append(section);
      if (focusId === setup.id) control.focus();
    }
    if (setups.length < MAX_SETUPS) {
      const add = action("Add setup", () => {
        const id = crypto.randomUUID();
        setups.push({ id, title: "", details: [] });
        operation.setups = setups;
        openSetups.add(id);
        draft.save();
        onSetupsChange();
        render(id);
      });
      add.classList.add("mfg-add-setup", "mfg-entry-add");
      add.prepend(icon("plus"));
      setupActions.append(add);
    }
  }
  render();
  return root;
}
