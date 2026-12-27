import { contextMenu } from "./context-menu.js";
import { itemIcon } from "./item-icon.js";
import { bulkSelectToggle } from "./bulk-owners.js";
import { collectionOwnerName } from "./parts-views.js";
import { button } from "./ui.js";
import { node } from "./workshop-ui.js";

function menu(label, options) {
  const select = node("select", "", "ui-control");
  select.setAttribute("aria-label", label);
  for (const [value, text] of options) select.add(new Option(text, value));
  return select;
}

export function renderCollectionManager({
  editor,
  data,
  owners,
  personal,
  save,
  saveProfile,
  close,
  matches,
}) {
  const groups = [...data.collections].sort((a, b) =>
    a.name.localeCompare(b.name, "en", { numeric: true }),
  );
  const selected = new Set(),
    mine = new Set(personal?.collections);
  const profile = personal?.profiles.find((p) => p.id === personal.profile);
  const form = node("form"),
    heading = node("div", "", "parts-heading-row");
  heading.append(node("h3", "Manage collections"));
  if (profile)
    heading.append(node("span", "List profile · " + profile.name, "muted"));
  let bulk = false;
  const { toggle, show } = bulkSelectToggle(() => {
    bulk = !bulk;
    show(bulk);
    resetAction();
    if (bulk) {
      rows.before(summary);
      changes.replaceChildren(action, owner);
      rows.after(changes);
    } else summary.remove();
    renderRows();
  });
  if (owners || personal) heading.append(toggle);
  const filters = node("div", "", "collection-manager-controls");
  const search = node("input", "", "ui-control");
  search.type = "search";
  search.placeholder = "Search collections";
  search.setAttribute("aria-label", search.placeholder);
  filters.append(search);
  const assigned = new Set(groups.map((c) => c.ownerId).filter(Boolean));
  const ownerFilter = menu("Filter by owner", [
    ["", "All owners"],
    [":none", "Unassigned"],
  ]);
  const owner = menu("New owner", [
    ["", "Choose owner"],
    [":none", "Unassigned"],
  ]);
  if (owners) {
    for (const person of owners.values()) {
      if (!person.archived || assigned.has(person.id))
        ownerFilter.add(
          new Option(collectionOwnerName(owners, person.id), person.id),
        );
      if (!person.archived) owner.add(new Option(person.name, person.id));
    }
    if ([...assigned].some((id) => !owners.has(id)))
      ownerFilter.add(new Option("Unavailable owner", ":missing"));
    filters.append(ownerFilter);
  }
  const membership = menu("Filter by My collections", [
    ["", "All collections"],
    ["yes", "In My collections"],
    ["no", "Outside My collections"],
  ]);
  if (personal) filters.append(membership);
  const summary = node("div", "", "parts-heading-row");
  const selectLabel = node("label", "", "parts-check");
  const all = node("input"),
    visibleCount = node("span");
  all.type = "checkbox";
  all.setAttribute("aria-label", "Select visible");
  selectLabel.append(all, visibleCount);
  const reset = button(
    "Clear selection",
    () => {
      selected.clear();
      renderRows();
    },
    { variant: "quiet", small: true },
  );
  summary.append(selectLabel, reset);
  const rows = node("div", "", "parts-choices");
  const changes = node("div", "", "collection-manager-controls");
  const choices = [
    ["", "Choose action"],
    ...(owners ? [["owner", "Change owner"]] : []),
    ...(personal
      ? [
          ["add", "Add to My collections"],
          ["remove", "Remove from My collections"],
        ]
      : []),
  ];
  const action = menu("Bulk action", choices);
  const status = node("span", "", "muted"),
    error = node("div", "", "error");
  status.setAttribute("role", "status");
  error.setAttribute("role", "alert");
  const footer = node("div", "", "parts-heading-row");
  const submit = button("Save changes", null, {
    variant: "primary",
    small: true,
  });
  submit.type = "submit";
  footer.append(status, button("Cancel", close, { small: true }), submit);
  form.append(heading, filters, rows);
  if (!owners && !personal)
    form.append(
      node(
        "p",
        "Reload Parts to change collection owners or personal lists.",
        "muted",
      ),
    );
  form.append(error, footer);
  editor.replaceChildren(form);

  let visible = [];
  let single = null;
  function resetAction() {
    single = null;
    selected.clear();
    action.value = owner.value = "";
    changes.remove();
    error.replaceChildren();
  }
  function singleAction(group) {
    const plus = button(
      "",
      () => {
        if (dismiss) return dismiss();
        const entries = choices.filter(
          ([kind]) =>
            kind === "owner" ||
            kind === (mine.has(group.id) ? "remove" : "add"),
        );
        plus.setAttribute("aria-expanded", "true");
        dismiss = contextMenu(
          plus,
          null,
          entries.map(([value, label]) => ({
            label,
            run() {
              if (!plus.isConnected) return;
              // Choosing a menu item prepares one explicit change. Save uses
              // the same revision checks and write path as a bulk selection.
              resetAction();
              single = group;
              selected.add(group.id);
              action.value = value;
              if (value === "owner") {
                changes.replaceChildren(owner);
                rows.after(changes);
              }
              update();
              (value === "owner" ? owner : submit).focus();
            },
          })),
          {
            label: "Actions for " + group.name,
            flip: true,
            onClose: () => {
              dismiss = null;
              plus.setAttribute("aria-expanded", "false");
            },
          },
        );
      },
      { small: true },
    );
    let dismiss = null;
    plus.append(itemIcon("add"));
    plus.setAttribute("aria-label", "Actions for " + group.name);
    plus.setAttribute("aria-expanded", "false");
    plus.setAttribute("aria-haspopup", "menu");
    plus.disabled = !owners && !personal;
    return plus;
  }
  // Filter changes never enlarge a selection. Count hidden checks explicitly
  // so someone gathering collections across searches knows what will be saved.
  function affected(group) {
    if (!selected.has(group.id)) return false;
    switch (action.value) {
      case "owner":
        return !!owner.value && owner.value !== (group.ownerId || ":none");
      case "add":
        return !mine.has(group.id);
      case "remove":
        return mine.has(group.id);
      default:
        return false;
    }
  }
  function update() {
    submit.hidden = !bulk && !single;
    const total = groups.filter(affected).length;
    submit.disabled = !total;
    owner.hidden = action.value !== "owner";
    if (!bulk) {
      status.textContent = single
        ? single.name + " · " + action.selectedOptions[0].textContent
        : "";
      return;
    }
    const count = visible.filter((c) => selected.has(c.id)).length;
    all.disabled = !visible.length;
    all.checked = !!visible.length && count === visible.length;
    all.indeterminate = !!count && !all.checked;
    visibleCount.textContent = "Select visible (" + visible.length + ")";
    reset.disabled = !selected.size;
    status.textContent = [
      selected.size + " selected",
      selected.size > count && selected.size - count + " hidden",
      action.value && !owner.hidden && !owner.value
        ? "Choose an owner"
        : action.value &&
          selected.size &&
          (total ? total + " to update" : "No changes"),
    ]
      .filter(Boolean)
      .join(" · ");
  }
  function renderRows() {
    // Single-row edits cannot stay armed behind a new filter. Multi-select
    // keeps its visible and hidden counts until the user chooses Done.
    if (!bulk && single) resetAction();
    const query = search.value.trim();
    visible = groups.filter((group) => {
      const id = !group.ownerId
        ? ":none"
        : owners?.has(group.ownerId)
          ? group.ownerId
          : ":missing";
      return (
        (!ownerFilter.value || ownerFilter.value === id) &&
        (!membership.value ||
          mine.has(group.id) === (membership.value === "yes")) &&
        (!query || matches(group, query))
      );
    });
    rows.replaceChildren();
    for (const group of visible) {
      const label = node(
        bulk ? "label" : "div",
        "",
        "parts-check collection-manager-choice",
      );
      if (bulk) {
        const check = node("input");
        check.type = "checkbox";
        check.checked = selected.has(group.id);
        check.setAttribute("aria-label", group.name);
        check.onchange = () => {
          if (check.checked) selected.add(group.id);
          else selected.delete(group.id);
          update();
        };
        label.append(check);
      } else label.append(singleAction(group));
      const details = node("span");
      details.append(
        node("span", group.name),
        node(
          "small",
          [
            owners && collectionOwnerName(owners, group.ownerId),
            group.partIds.length +
              (group.partIds.length === 1 ? " member" : " members"),
            mine.has(group.id) && "In My collections",
          ]
            .filter(Boolean)
            .join(" · "),
          "muted",
        ),
      );
      label.append(details);
      rows.append(label);
    }
    if (!visible.length)
      rows.append(
        node(
          "p",
          groups.length ? "No matching collections." : "No collections yet.",
          "muted",
        ),
      );
    update();
  }
  all.onchange = () => {
    for (const group of visible)
      if (all.checked) selected.add(group.id);
      else selected.delete(group.id);
    renderRows();
  };
  search.oninput = ownerFilter.onchange = membership.onchange = renderRows;
  action.onchange = owner.onchange = update;
  form.onkeydown = (event) => {
    if (event.isComposing) return;
    // A search can have hidden checked rows. Require an explicit save.
    if (event.key === "Enter" && event.target === search)
      event.preventDefault();
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    const changed = groups.filter(affected);
    if (!changed.length) return;
    const notice =
      changed.length +
      (changed.length === 1 ? " collection updated." : " collections updated.");
    if (action.value === "owner") {
      const collections = data.collections.map((group) => {
        if (!affected(group)) return group;
        // A previous owner transfer belongs to that assignment only. The server
        // supplies the current handoff marker if one is needed on the new owner.
        const next = { ...group };
        delete next.ownerHandoffAt;
        if (owner.value === ":none") delete next.ownerId;
        else next.ownerId = owner.value;
        return next;
      });
      return void save({ ...data, collections }, notice);
    }
    // Never rewrite the user's existing ordering from the sorted search results.
    const collections =
      action.value === "add"
        ? [...personal.collections, ...changed.map((c) => c.id)]
        : personal.collections.filter((id) => !selected.has(id));
    void saveProfile({ ...personal, collections }, notice);
  };
  renderRows();
}
