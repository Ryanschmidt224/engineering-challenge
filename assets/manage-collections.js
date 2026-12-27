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
  const action = menu("Bulk action", [
    ["", "Choose action"],
    ...(owners ? [["owner", "Change owner"]] : []),
    ...(personal
      ? [
          ["add", "Add to My collections"],
          ["remove", "Remove from My collections"],
        ]
      : []),
  ]);
  changes.append(action, owner);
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
  form.append(heading, filters, summary, rows);
  if (owners || personal) form.append(changes);
  else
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
    const count = visible.filter((c) => selected.has(c.id)).length;
    all.disabled = !visible.length;
    all.checked = !!visible.length && count === visible.length;
    all.indeterminate = !!count && !all.checked;
    visibleCount.textContent = "Select visible (" + visible.length + ")";
    reset.disabled = !selected.size;
    owner.hidden = action.value !== "owner";
    const total = groups.filter(affected).length;
    submit.disabled = !total;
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
      const label = node("label", "", "parts-check collection-manager-choice");
      const check = node("input");
      check.type = "checkbox";
      check.checked = selected.has(group.id);
      check.setAttribute("aria-label", group.name);
      check.onchange = () => {
        if (check.checked) selected.add(group.id);
        else selected.delete(group.id);
        update();
      };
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
      label.append(check, details);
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
