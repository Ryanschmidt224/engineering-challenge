import { projectLabel } from "./project-identity.js";
import { node } from "./workshop-ui.js?v=workshop-values-20261128";
import { initDirectory } from "./project-directory.js?v=project-numbers-20261128";
import { ownerChoices } from "./website-settings-client.js?v=offsite-backup-20261128";
import { showProjectDeletion } from "./project-delete.js?v=workshop-values-20261128";

export function projectCatalog(ctx, projects, create = null) {
  const projectOwners = ownerChoices(
    projects.map((project) => project.owner_name),
  );
  const root = node("div", "", "project-stack"),
    toolbar = node("div", "", "ui-directory-toolbar"),
    searchLabel = node("label", "", "ui-toolbar-search"),
    search = node("input", "", "ui-control"),
    sortLabel = node("label", "Sort by", "ui-toolbar-field"),
    sort = node("select", "", "ui-control"),
    status = node("span", "", "muted ui-toolbar-count"),
    grid = node("div"),
    empty = node("p", "", "muted");
  root.dataset.projectCatalog = "";
  search.type = "search";
  search.placeholder = "Search projects…";
  search.setAttribute("aria-label", "Search projects");
  searchLabel.append(search);
  sort.setAttribute("aria-label", "Project sort order");
  const ownerLabel = node("label", "Owner", "ui-toolbar-field"),
    owner = node("select", "", "ui-control");
  owner.setAttribute("aria-label", "Filter projects by owner");
  for (const value of ["", ...projectOwners]) {
    const option = node("option", value || "All owners");
    option.value = value;
    owner.append(option);
  }
  ownerLabel.append(owner);
  for (const [value, label] of [
    ["name_asc", "Name A–Z"],
    ["name_desc", "Name Z–A"],
    ["newest", "Newest"],
    ["oldest", "Oldest"],
  ]) {
    const option = node("option", label);
    option.value = value;
    sort.append(option);
  }
  sortLabel.append(sort);
  status.setAttribute("aria-live", "polite");
  toolbar.append(
    ...(create ? [create] : []),
    searchLabel,
    ownerLabel,
    sortLabel,
    status,
  );
  root.append(toolbar, grid, empty);
  try {
    const saved = JSON.parse(
      localStorage.getItem("bs-engine-project-search") || "{}",
    );
    if (typeof saved?.q === "string") search.value = saved.q;
    if ([...sort.options].some((option) => option.value === saved?.sort))
      sort.value = saved.sort;
    if (projectOwners.includes(saved?.owner)) owner.value = saved.owner;
  } catch {}
  const items = projects.map((project) => ({
      ...project,
      shortSummary: project.short_summary || "",
      description: project.description || "",
      displayName:
        (project.deletion_state ? "Deleting — " : "") + projectLabel(project),
      createdAt: project.created_at,
      tags: [project.owner_name || "Ryan"],
    })),
    directory = initDirectory({
      grid,
      toolbar,
      projects: () => items,
      tags: () => (owner.value ? [owner.value.toLowerCase()] : []),
      search,
      sort,
      status,
      empty,
      viewLabel: "Project view",
      storageKey: "bs-engine-project-view",
      coverUrl: (project) =>
        project.cover_file_id
          ? "/api/project-engine/projects/" +
            project.id +
            "/files/" +
            project.cover_file_id +
            "?inline=1"
          : null,
      onOpen: (project) => {
        const original = projects.find((row) => row.id === project.id);
        return original.deletion_state
          ? showProjectDeletion(ctx, original)
          : ctx.navigate(project.id);
      },
    }),
    remember = () => {
      try {
        localStorage.setItem(
          "bs-engine-project-search",
          JSON.stringify({
            q: search.value,
            sort: sort.value,
            owner: owner.value,
          }),
        );
      } catch {}
    };
  search.addEventListener("input", remember);
  sort.addEventListener("change", remember);
  owner.addEventListener("change", () => {
    remember();
    directory.render();
  });
  directory.render();
  return root;
}
