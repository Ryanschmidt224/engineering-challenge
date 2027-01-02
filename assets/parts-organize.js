import { organizationKey } from "./part-organization.js";
import { titleOf, assemblyHref, collectionOwnerName } from "./parts-views.js";
import { node } from "./workshop-ui.js";
import { button } from "./ui.js";

const action = (label, run, variant = "") =>
  button(label, run, { small: true, variant });
const row = (...children) => {
  const box = node("div", "", "parts-heading-row");
  box.append(...children);
  return box;
};
const note = (text) => node("p", text, "muted");
function input(title, value = "", max = 72) {
  const field = node("input", "", "ui-control");
  field.setAttribute("aria-label", title);
  field.placeholder = title;
  field.maxLength = max;
  field.value = value;
  return field;
}
function check(text, checked, change) {
  const box = node("input"),
    label = node("label", "", "parts-check");
  box.type = "checkbox";
  box.checked = checked;
  box.onchange = () => change(box.checked);
  label.append(box, node("span", text));
  return { label, box };
}
export function editSet(list, keys, enabled) {
  const set = new Set(list);
  for (const k of keys)
    if (enabled) set.add(k);
    else set.delete(k);
  return [...set];
}
function applyMembers(data, group, ids) {
  return group
    ? {
        ...data,
        collections: data.collections.map((g) =>
          g.id === group.id ? { ...g, partIds: ids } : g,
        ),
      }
    : { ...data, commonStock: ids };
}
function chooseMembers({ group, index, data, stockable, finish, add }) {
  const ids = new Set(group ? group.partIds : data.commonStock);
  const choices = [...index.records].filter(([, p]) => group || stockable(p));
  const search = input("Find a part", "", 180);
  search.type = "search";
  const area = node("div", "", "parts-choices"),
    count = node("span", "", "muted");
  const change = (key, on) => {
    if (on) ids.add(key);
    else ids.delete(key);
  };
  // Only paint the first page of a large catalog. Preserve the entire set
  // so a search or a temporarily unavailable part cannot clear other choices.
  function paint(limit = 100) {
    const words = search.value.toLowerCase().trim().split(/\s+/);
    const visible = choices.filter(([, p]) => {
      const label = [titleOf(p), p.manufacturer, p.mpn, p.short_name]
        .join(" ")
        .toLowerCase();
      return words.every((w) => label.includes(w));
    });
    const info = () => {
      count.textContent =
        visible.length +
        " matches · " +
        choices.filter(([id]) => ids.has(id)).length +
        " selected";
    };
    area.replaceChildren();
    for (const [id, p] of visible.slice(0, limit)) {
      area.append(
        check(titleOf(p), ids.has(id), (on) => {
          change(id, on);
          info();
        }).label,
      );
    }
    if (visible.length > limit)
      area.append(action("Show more", () => paint(limit + 100)));
    if (!visible.length) area.append(note("No matching records."));
    info();
  }
  search.oninput = () => paint();
  add(
    group ? "Choose members for " + group.name : "Choose common parts",
    note(
      group
        ? "Check to add or uncheck to remove. The original records and bills of materials stay intact."
        : "Choose the items you normally keep on hand. This leaves inventory counts and reorder settings unchanged.",
    ),
    row(search, count),
    area,
  );
  paint();
  finish(
    "Save selection",
    () => applyMembers(data, group, [...ids]),
    group ? "Collection updated." : "Common parts updated.",
  );
}
function collectionOwner(owners, prior = "", title = "Collection owner") {
  const label = node("label", title);
  const field = node("select", "", "ui-control");
  field.add(new Option("Unassigned", ""));
  for (const person of owners.values())
    if (!person.archived) field.add(new Option(person.name, person.id));
  if (prior && (!owners.has(prior) || owners.get(prior).archived)) {
    const previous = new Option(collectionOwnerName(owners, prior), prior);
    previous.disabled = true;
    field.add(previous);
  }
  field.value = prior;
  label.append(field);
  return { label, field };
}
function editCollection({
  kind,
  group,
  data,
  open,
  add,
  finish,
  owners,
  team,
}) {
  const isNew = kind === "new";
  const name = input("Collection name", group?.name),
    description = input("Description (optional)", group?.description, 220);
  name.required = true;
  add(isNew ? "New collection" : "Edit collection", name, description);
  const owner = owners && collectionOwner(owners, group?.ownerId);
  if (owner)
    add(
      null,
      owner.label,
      note(
        "This leaves each part’s engineering and manufacturing owners unchanged.",
      ),
    );
  else if (team)
    add(null, note("People could not load. Reload Parts to change the owner."));
  if (group)
    add(
      null,
      action("Delete collection", () => open("delete", { group }), "danger"),
    );
  const id = group?.id || crypto.randomUUID();
  finish(
    isNew ? "Create collection" : "Save collection",
    () => {
      // A disabled team or a failed directory read must preserve the link.
      const ownerId = owner ? owner.field.value : group?.ownerId;
      const record = {
        id,
        name: name.value.trim(),
        description: description.value.trim(),
        partIds: group?.partIds || [],
        ...(group?.number && { number: group.number }),
        ...(group?.pinned && { pinned: true }),
        ...(ownerId && { ownerId }),
      };
      if (!record.name) throw Error("Enter a collection name.");
      if (
        data.collections.some(
          (c) =>
            c.id !== id && c.name.toLowerCase() === record.name.toLowerCase(),
        )
      )
        throw Error("That collection name is already in use.");
      return {
        ...data,
        collections: isNew
          ? [...data.collections, record]
          : data.collections.map((c) => (c.id === id ? record : c)),
      };
    },
    isNew
      ? "Collection created. Choose Add parts to select its members."
      : "Collection saved.",
    id,
  );
}

function collectionSearch(onChange) {
  const search = input("Filter collections", "", 180);
  search.type = "search";
  search.oninput = () => onChange();
  // Enter finishes a search. It must not save a partially reviewed edit.
  search.onkeydown = (e) => {
    if (e.key === "Enter") e.preventDefault();
  };
  return search;
}

function memberships({ data, items, add, finish, matches }) {
  const ids = new Set(items.map(organizationKey));
  const parts =
    ids.size + (ids.size === 1 ? " selected part" : " selected parts");
  add("Change collections for " + parts);
  if (!data.collections.length) {
    add(null, note("Use Organize to create a collection for these parts."));
    return;
  }
  const mode = node("select", "", "ui-control");
  mode.setAttribute("aria-label", "Collection action");
  mode.add(new Option("Add to collections", "add"));
  mode.add(new Option("Remove from collections", "remove"));
  mode.add(new Option("Replace all memberships", "replace"));
  const search = collectionSearch(draw);
  const instructions = note("");
  const choices = node("div", "", "parts-choices");
  const count = node("span", "", "muted");
  const summary = node("p", "", "membership-summary");
  summary.setAttribute("role", "status");
  const review = node("details", "", "membership-review");
  const effects = node("ul");
  review.append(node("summary", "Review changes"), effects);
  const confirm = check(
    "Replace all memberships for the " + parts + ".",
    false,
    () => update(false),
  );
  // Each action starts with its own explicit choices. A filter only changes
  // which rows are visible, and switching actions never reverses a prior edit.
  const selections = { add: new Set(), remove: new Set(), replace: new Set() };
  const included = new Map(
    data.collections.map((g) => [
      g.id,
      g.partIds.reduce((n, id) => n + Number(ids.has(id)), 0),
    ]),
  );
  let visible;
  function target(group) {
    const selected = selections[mode.value].has(group.id);
    if (mode.value === "replace") return selected;
    return selected ? mode.value === "add" : null;
  }
  function update(reset = true) {
    const replace = mode.value === "replace";
    if (reset) confirm.box.checked = false;
    confirm.label.hidden = !replace;
    const selected = selections[mode.value];
    const hidden =
      selected.size - visible.filter((g) => selected.has(g.id)).length;
    count.textContent =
      visible.length + " of " + data.collections.length + " collections";
    let added = 0,
      removed = 0;
    effects.replaceChildren();
    for (const group of data.collections) {
      const wanted = target(group);
      if (wanted === null) continue;
      const n = included.get(group.id);
      const delta = wanted ? ids.size - n : n;
      if (!delta) continue;
      if (wanted) added += delta;
      else removed += delta;
      effects.append(
        node(
          "li",
          group.name +
            " · " +
            (wanted ? "Add " : "Remove ") +
            delta +
            (delta === 1 ? " part" : " parts"),
        ),
      );
    }
    const changed = added + removed > 0;
    summary.textContent =
      selected.size +
      " chosen" +
      (hidden ? " (" + hidden + " hidden by filter)" : "") +
      " · Memberships to add " +
      added +
      " · To remove " +
      removed;
    review.hidden = !changed;
    instructions.textContent = replace
      ? selected.size
        ? "Every selected part will belong only to the checked collections. This removes other memberships, including those hidden by the filter."
        : "No collections chosen. Replacing now will remove the selected parts from every collection."
      : mode.value === "add"
        ? "Add the selected parts to the checked collections. Keep all other memberships."
        : "Remove the selected parts from the checked collections. Keep all other memberships.";
    submit.disabled = !changed || (replace && !confirm.box.checked);
  }
  function draw(limit = 100) {
    choices.replaceChildren();
    visible = data.collections.filter((g) => matches(g, search.value));
    const selected = selections[mode.value];
    for (const group of visible.slice(0, limit)) {
      const n = included.get(group.id);
      const { label, box } = check(group.name, selected.has(group.id), (on) => {
        if (on) selected.add(group.id);
        else selected.delete(group.id);
        update();
      });
      box.setAttribute("aria-label", group.name);
      box.disabled =
        (mode.value === "add" && n === ids.size) ||
        (mode.value === "remove" && n === 0);
      label.classList.add("membership-choice");
      label.append(
        node("small", n + " of " + ids.size + " already in", "muted"),
      );
      choices.append(label);
    }
    if (visible.length > limit)
      choices.append(action("Show more collections", () => draw(limit + 100)));
    if (!visible.length) choices.append(note("No matching collections."));
    choices.scrollTop = 0;
    update();
  }
  add(
    null,
    mode,
    instructions,
    row(search, count),
    choices,
    summary,
    review,
    confirm.label,
  );
  const submit = finish(
    "Apply changes",
    () => {
      if (submit.disabled)
        throw Error("Review the collection changes before applying.");
      return {
        ...data,
        collections: data.collections.map((group) => {
          const wanted = target(group);
          return wanted === null
            ? group
            : { ...group, partIds: editSet(group.partIds, ids, wanted) };
        }),
      };
    },
    "Collection memberships updated.",
  );
  mode.onchange = () => draw();
  draw();
}

function organize({
  data,
  items,
  stockable,
  inventory,
  add,
  finish,
  owners,
  matches,
}) {
  const keys = items.map(organizationKey);
  const draft = structuredClone(data);
  const area = node("div", "", "parts-choices");
  // A mixed checkbox starts indeterminate. Change a membership only if
  // explicitly toggled, preserving each part's other existing memberships.
  function toggle(name, source, key, eligible = keys) {
    const set = new Set(source[key]);
    const cnt = eligible.filter((id) => set.has(id)).length;
    const { label, box } = check(
      name,
      cnt === eligible.length,
      (on) => (source[key] = editSet(source[key], eligible, on)),
    );
    box.indeterminate = !!cnt && cnt < eligible.length;
    area.append(label);
  }
  const physical = items.filter(stockable).map(organizationKey);
  if (inventory && physical.length) {
    toggle("Common parts", draft, "commonStock", physical);
    area.append(
      note(
        (physical.length < keys.length
          ? "Applies to " + physical.length + " physical items. "
          : "") + "Reorder settings and quantities stay unchanged.",
      ),
    );
  }
  area.append(node("strong", "Collections"));
  const search = collectionSearch(() => {
    for (const [group, label] of collectionLabels)
      label.hidden = !matches(group, search.value);
  });
  const collectionLabels = new Map();
  if (draft.collections.length > 6) area.append(search);
  for (const c of draft.collections) {
    toggle(c.name, c, "partIds");
    collectionLabels.set(c, area.lastElementChild);
  }
  const create = input("New collection (optional)");
  add(
    items.length === 1
      ? "Organize " + titleOf(items[0])
      : "Organize " + keys.length + " selected parts",
    area,
    create,
  );
  const owner = owners && collectionOwner(owners, "", "New collection owner");
  if (owner) {
    owner.label.hidden = true;
    create.oninput = () => (owner.label.hidden = !create.value.trim());
    add(null, owner.label);
  }
  finish(
    "Save changes",
    () => {
      const name = create.value.trim();
      if (
        name &&
        draft.collections.some(
          (c) => c.name.toLowerCase() === name.toLowerCase(),
        )
      )
        throw Error("That collection already exists. Check it above.");
      return name
        ? {
            ...draft,
            collections: [
              ...draft.collections,
              {
                name,
                id: crypto.randomUUID(),
                description: "",
                partIds: keys,
                ...(owner?.field.value && { ownerId: owner.field.value }),
              },
            ],
          }
        : draft;
    },
    "Saved collections and stock preferences.",
  );
}
function compare({ group, index, href, data, add, finish }) {
  const assembly = node("select", "", "ui-control");
  assembly.setAttribute("aria-label", "Compare with assembly");
  const ids = new Set(group.partIds);
  // Prefer the original workspace in an imported collection, even when a
  // nested subassembly happens to appear before it in the parts directory.
  const rank = (key, p) =>
    p.workspaceId && group.id === "legacy-" + p.workspaceId && ids.has(key)
      ? 2
      : Number(ids.has(key));
  const candidates = [...index.records]
    .filter(([, item]) => item.components?.length)
    .sort(([a, left], [b, right]) => rank(b, right) - rank(a, left));
  const area = node("div", "", "parts-compare");
  add(
    "Compare with BOM",
    note(
      "The bill of materials lists the direct components in one assembly. Collection memberships never change its quantities.",
    ),
  );
  if (!candidates.length) {
    add(
      null,
      note("Add a component to a part or assembly to compare its BOM here."),
    );
    return;
  }
  for (const [id, p] of candidates) assembly.add(new Option(titleOf(p), id));
  add(null, assembly, area);
  function link(p) {
    const anchor = node("a", titleOf(p));
    anchor.href = p.workspaceId ? assemblyHref(p.id) : href(p);
    return anchor;
  }
  function paint() {
    const groupOnly = node("section"),
      inside = node("section"),
      target = index.records.get(assembly.value);
    const members = new Set(target.components.map((line) => line.partId));
    groupOnly.append(node("h4", "Collection only"));
    const title = node("h4", "Components of ");
    title.append(link(target));
    inside.append(title);
    for (const id of ids) {
      const p = index.records.get(id);
      if (p && id !== assembly.value && !members.has(id))
        groupOnly.append(
          row(
            link(p),
            action("Remove", () => {
              ids.delete(id);
              paint();
            }),
          ),
        );
    }
    if (groupOnly.childElementCount === 1)
      groupOnly.append(note("No additional members."));
    for (const line of target.components) {
      const p = index.records.get(line.partId);
      const status = ids.has(line.partId)
        ? node("span", "In both", "muted")
        : p
          ? action("Collect", () => {
              ids.add(line.partId);
              paint();
            })
          : "";
      inside.append(
        row(
          p ? link(p) : "Unavailable part",
          node("strong", "× " + line.quantity + " " + (line.unit || "")),
          status,
        ),
      );
    }
    area.replaceChildren(groupOnly, inside);
  }
  assembly.onchange = paint;
  paint();
  finish(
    "Save membership",
    () => applyMembers(data, group, [...ids]),
    "Collection updated. The bill of materials is unchanged.",
  );
}

export function organizationPanel(options) {
  const { editor, close, kind, group, data, save } = options;
  const form = node("form"),
    error = node("div", "", "error");
  error.setAttribute("role", "alert");
  const cancel = action("Cancel", close);
  const footer = row(cancel);
  function add(text, ...fields) {
    if (text) form.append(node("h3", text));
    form.append(...fields);
  }
  function finish(title, value, notice, destination) {
    const submit = action(
      title,
      null,
      kind === "delete" ? "danger" : "primary",
    );
    submit.type = "submit";
    footer.append(submit);
    form.onsubmit = (event) => {
      event.preventDefault();
      try {
        if (options.isCurrent && !options.isCurrent())
          throw Error(
            "The selected parts changed. Reopen the editor to review the current selection.",
          );
        void save(value(), notice, destination);
      } catch (e) {
        error.textContent = e.message;
      }
    };
    return submit;
  }
  const ctx = { ...options, add, finish };
  if (kind === "delete") {
    add(
      "Delete " + group.name + "?",
      note(
        "This collection has " +
          group.partIds.length +
          (group.partIds.length === 1 ? " member." : " members.") +
          " Deleting it keeps all parts, inventory, assemblies and published configurations.",
      ),
    );
    finish(
      "Delete collection",
      () => ({
        ...data,
        collections: data.collections.filter((g) => g.id !== group.id),
      }),
      "Collection removed. All parts retained.",
      "all",
    );
  } else if (kind === "members") chooseMembers(ctx);
  else if (kind === "memberships") memberships(ctx);
  else if (kind === "organize") organize(ctx);
  else if (kind === "compare") {
    cancel.textContent = "Close";
    compare(ctx);
  } else editCollection(ctx);
  form.append(error, footer);
  form.onkeydown = (e) => {
    if (e.key === "Escape") close();
  };
  editor.replaceChildren(form);
}
