import { featureVisibility } from "./feature-visibility.js";
import { projectPhotoUrl } from "./project-photo-urls.js";
import { projectLabel, projectNumber } from "./project-identity.js";
import { node } from "./workshop-ui.js";
import { catalogPhoto, catalogView } from "./catalog-view.js";
import { ownerChoices } from "./website-settings-client.js";
import { showProjectDeletion } from "./project-delete.js";
import { projectCategories } from "./project-overview-model.js";

const metadataColumns = [
  ["modified_at", "Date modified", "modified_asc", "modified_desc"],
  ["created_at", "Date created", "oldest", "newest"],
  ["size_bytes", "Size", "size_asc", "size_desc"],
  ["part_qty", "Part qty", "qty_asc", "qty_desc"],
];
const columns = [
  ["project_number", "Project number", "number_asc", "number_desc"],
  ["name", "Project", "name_asc", "name_desc"],
  ["category", "Category", "category_asc", "category_desc"],
  ...metadataColumns,
];
const hints = {
  size_bytes: "Uploaded files, excluding external links",
  part_qty:
    "Pieces including nested parts, excluding assemblies, tools and non-piece units",
};
const preferenceKey = "bs-engine-project-search";
const fallback = "Uncategorized";
const date = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "numeric",
  day: "numeric",
});
const fullDate = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
const qty = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 12 });
const names = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});
const category = (p) => p.category || fallback;
const title = (p) => (p.deletion_state ? "Deleting — " : "") + projectLabel(p);
const bytes = (size) => {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (size >= 1024 && i < units.length - 1) {
    size /= 1024;
    i++;
  }
  return Number(size.toFixed(1)) + " " + units[i];
};
const headerSort = (sort) =>
  columns.find(([, , up, down]) => [up, down].includes(sort));
function sorted(rows, sort) {
  const [key, , , down] = headerSort(sort),
    direction = sort === down ? -1 : 1;
  const value = key === "category" ? category : (p) => p[key];
  return rows.sort((a, b) => {
    const x = value(a),
      y = value(b);
    return (
      direction * (typeof x === "number" ? x - y : names.compare(x, y)) ||
      names.compare(a.name, b.name) ||
      a.id.localeCompare(b.id)
    );
  });
}
function select(label, entries, selected) {
  const control = node("select", "", "ui-control");
  control.setAttribute("aria-label", label);
  for (const [value, text] of entries) control.append(new Option(text, value));
  if ([...control.options].some((o) => o.value === selected))
    control.value = selected;
  return control;
}
function photo(project, preview = false) {
  const src =
    project.cover_file_id &&
    !project.deletion_state &&
    projectPhotoUrl(
      project.id,
      project.cover_file_id,
      preview ? "preview" : "thumb",
    );
  return catalogPhoto(project.name, src, preview, "No project photo");
}
function description(project, key, full = false) {
  if (key === "part_qty")
    return (
      qty.format(project.part_qty) +
      (full ? " total · " + project.unique_parts + " unique" : "")
    );
  if (key === "size_bytes") return bytes(project.size_bytes);
  if (key === "category") return category(project);
  const when = Date.parse(project[key]);
  return Number.isFinite(when) ? (full ? fullDate : date).format(when) : "—";
}
function metadata(p) {
  const dl = node("dl");
  if (featureVisibility().team)
    dl.append(node("dt", "Owner"), node("dd", p.owner_name));
  if (p.archived_at)
    dl.append(
      node("dt", "Archived"),
      node("dd", description(p, "archived_at", true)),
    );
  for (const [key, label] of metadataColumns) {
    const term = node("dt", label);
    if (hints[key]) term.title = hints[key];
    dl.append(term, node("dd", description(p, key, true)));
  }
  return dl;
}

export function projectCatalog(ctx, projects, create = null) {
  const { button } = window.BSUI;
  const { team } = featureVisibility();
  const archived = projects.filter((p) => p.archived_at);
  const archivedIds = new Set(archived.map((p) => p.id));
  // A test keeps its parent link. Surface it here only while its parent is archived.
  const active = projects.filter(
    (p) =>
      !p.archived_at &&
      (!p.test_parent_id || archivedIds.has(p.test_parent_id)),
  );
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(preferenceKey));
  } catch {}
  const root = node("section", "", "project-catalog"),
    toolbar = node("div", "", "ui-directory-toolbar"),
    search = node("input", "", "ui-control"),
    visibility = select(
      "Filter projects by status",
      [
        ["active", "Active projects"],
        ["archived", "Archived projects"],
      ],
      "active",
    ),
    owners = ownerChoices([...active, ...archived].map((p) => p.owner_name)),
    owner = select(
      "Filter projects by owner",
      [["", "All owners"], ...owners.map((v) => [v, v])],
      saved?.owner,
    ),
    filter = select(
      "Filter projects by category",
      [
        ["", "All categories"],
        ...[...projectCategories, fallback].map((v) => [v, v]),
      ],
      saved?.category,
    ),
    sort = select(
      "Project sort order",
      columns.flatMap(([key, label, asc, desc]) => {
        const text =
          key === "name"
            ? "Name"
            : key === "modified_at"
              ? "Modified"
              : key === "created_at"
                ? "Created"
                : label;
        return [
          [asc, text + " ↑"],
          [desc, text + " ↓"],
        ];
      }),
      saved?.sort || "modified_desc",
    ),
    list = node("div", "", "project-catalog-list"),
    status = node("span", "", "muted"),
    footer = node("div", "", "project-catalog-footer"),
    view = catalogView({
      label: "Project view",
      storageKey: "bs-engine-project-view",
      groupLabel: "Group by category",
      previewLabel: "Project preview",
      list,
      saved,
      remember,
      render,
    });
  root.dataset.projectCatalog = "";
  search.type = "search";
  search.placeholder = "Search projects…";
  search.setAttribute("aria-label", "Search projects");
  if (typeof saved?.q === "string") search.value = saved.q;
  sort.title = "Sort by";
  status.setAttribute("aria-live", "polite");
  toolbar.append(
    ...(create ? [create] : []),
    search,
    ...(archived.length ? [visibility] : []),
    filter,
    ...(team ? [owner] : []),
    sort,
    view.controls,
  );
  const clear = button(
    "Show all projects",
    () => {
      search.value = owner.value = filter.value = "";
      changed();
      search.focus();
    },
    { variant: "quiet", small: true },
  );
  footer.append(status, clear);
  root.append(toolbar, view.shell, footer);

  function remember() {
    try {
      localStorage.setItem(
        preferenceKey,
        JSON.stringify({
          q: search.value,
          owner: owner.value,
          category: filter.value,
          sort: sort.value,
          ...view.settings(),
        }),
      );
    } catch {}
  }
  function open(project) {
    if (project.deletion_state) return showProjectDeletion(ctx, project);
    return ctx.navigate(project.id);
  }
  function openButton(project, label) {
    const action = button(label, () => open(project), { variant: "quiet" });
    action.classList.add("project-catalog-link");
    return action;
  }
  function numberLine(number, caption) {
    const line = node("div", "", "muted");
    if (number) line.append(number, " · ");
    line.append(caption);
    return line;
  }
  function preview(project) {
    const details = node("div", "", "project-preview-details");
    const heading = node("h2"),
      number = openButton(project, projectNumber(project));
    heading.append(openButton(project, project.name));
    number.setAttribute(
      "aria-label",
      "Open previewed project " + number.textContent,
    );
    details.append(
      heading,
      numberLine(number, category(project)),
      metadata(project),
    );
    const summary = project.description || project.short_summary;
    if (summary) details.append(node("p", summary));
    details.append(
      button(
        project.deletion_state ? "Review deletion" : "Open project",
        () => open(project),
        { variant: "primary" },
      ),
    );
    return [photo(project, true), details];
  }
  function addCard(project, container, tile) {
    const card = node(tile ? "article" : "tr", "", "ui-project-card"),
      main = node("div", "", "project-catalog-project"),
      info = node("div"),
      link = openButton(project, project.name),
      number = openButton(project, projectNumber(project));
    card.dataset.catalogId = project.id;
    link.setAttribute("aria-label", "Open " + title(project));
    if (view.thumbnails) main.append(photo(project));
    info.append(link);
    if (team) info.append(numberLine(tile ? number : null, project.owner_name));
    else if (tile) info.append(number);
    if (project.deletion_state) info.prepend(node("strong", "Deleting — "));
    main.append(info);
    if (tile)
      card.append(
        main,
        node("span", category(project), "muted"),
        metadata(project),
      );
    else {
      for (const [key] of columns) {
        const td = card.insertCell();
        if (key === "name") td.append(main);
        else if (key === "project_number") td.append(number);
        else td.textContent = description(project, key);
        if (key.endsWith("_at")) td.title = description(project, key, true);
      }
    }
    view.register(project.id, {
      card,
      link,
      number,
      open: () => open(project),
      preview: () => preview(project),
    });
    container.append(card);
  }
  function createTable() {
    const table = node("table"),
      head = table.createTHead().insertRow();
    table.setAttribute("aria-label", "Projects");
    for (const [key, label, up, down] of columns) {
      const th = node("th"),
        current = [up, down].includes(sort.value);
      th.scope = "col";
      if (current)
        th.setAttribute(
          "aria-sort",
          sort.value === up ? "ascending" : "descending",
        );
      const action = button(
        label,
        () => {
          sort.value = current
            ? sort.value === up
              ? down
              : up
            : ["project_number", "name", "category"].includes(key)
              ? up
              : down;
          const left = list.scrollLeft;
          render();
          list.scrollLeft = left;
          list
            .querySelector("th[aria-sort] button")
            .focus({ preventScroll: true });
        },
        { variant: "quiet" },
      );
      if (hints[key]) action.title = hints[key];
      th.append(action);
      head.append(th);
    }
    list.append(table);
    return table.createTBody();
  }
  function render() {
    const showingArchive = visibility.value === "archived",
      visible = showingArchive ? archived : active,
      terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean),
      results = sorted(
        visible.filter((p) => {
          if (team && owner.value && owner.value !== p.owner_name) return false;
          if (filter.value && filter.value !== category(p)) return false;
          const text = [
            projectLabel(p),
            category(p),
            team ? p.owner_name : "",
            p.short_summary,
            p.description,
          ]
            .join(" ")
            .toLowerCase();
          return terms.every((term) => text.includes(term));
        }),
        sort.value,
      ),
      tiles = view.tiles;
    view.start();
    list.replaceChildren();
    clear.hidden = !(terms.length || (team && owner.value) || filter.value);
    clear.textContent = showingArchive
      ? "Show all archived projects"
      : "Show all projects";
    const count = (rows) =>
      qty.format(rows.reduce((n, p) => n + p.part_qty, 0)) + " parts";
    status.textContent = [
      results.length + " of " + visible.length + " projects",
      count(results),
      bytes(results.reduce((n, p) => n + p.size_bytes, 0)),
    ].join(" · ");
    if (!results.length)
      list.append(
        node(
          "p",
          visible.length
            ? "No projects match your search or filters."
            : archived.length
              ? "No active projects. Select Archived projects to restore one."
              : "No projects yet.",
          "muted",
        ),
      );
    else {
      const content = tiles ? list : createTable();
      const groups = view.grouped
        ? Map.groupBy(results, category)
        : new Map([["", results]]);
      const ordered = [...groups.keys()];
      if (headerSort(sort.value)[0] !== "category") ordered.sort(names.compare);
      for (const name of ordered) {
        const rows = groups.get(name);
        if (name) {
          const heading = tiles ? node("div") : node("th");
          if (tiles) content.append(heading);
          else {
            heading.colSpan = columns.length;
            content.insertRow().append(heading);
          }
          const fold = view.group(
            name,
            name +
              " · " +
              rows.length +
              (rows.length === 1 ? " project · " : " projects · ") +
              count(rows),
          );
          heading.append(fold);
        }
        if (!view.collapsed.has(name))
          for (const p of rows) addCard(p, content, tiles);
      }
    }
    view.finish();
  }
  function changed() {
    view.collapsed.clear();
    render();
  }
  search.oninput = changed;
  visibility.onchange = changed;
  owner.onchange = filter.onchange = changed;
  sort.onchange = render;
  render();
  return root;
}
