import { node } from "./workshop-ui.js";
import { partHref } from "./part-links.js";
import { button, section } from "./ui.js";
import { readControl } from "./part-page-mode.js";
import { revisionLetter } from "./project-presentation.js";

const ref = (project, id) => project + "/" + id;

// Group by original parent and build, then by physical parent occurrence.
// Two bearings in one housing count twice. Six copies of that housing
// still use two bearings per housing, not twelve.
export function componentUses(records, source) {
  const parts = new Map(
    records.filter((r) => r.partId).map((r) => [r.partId, r]),
  );
  const builds = new Set(
    (source?.assemblyConfig?.builds || []).map((b) => b.itemId).filter(Boolean),
  );
  const members = [
    source,
    ...records.filter(
      (r) => builds.has(r.itemId) && r.projectId === source.projectId,
    ),
  ];
  const groups = new Map(),
    placements = new Map();
  for (const item of records)
    for (const use of item.uses || [])
      if (use.parentId && use.parentPartId)
        placements.set(ref(use.projectId, use.occurrenceId), use);
  for (const member of members)
    for (const use of member?.uses || []) {
      const parent = parts.get(use.parentPartId);
      if (!parent || !use.parentId) continue;
      const key = [
        parent.partId,
        member.itemId,
        use.revision_level,
        use.unit,
      ].join("/");
      if (!groups.has(key))
        groups.set(key, {
          parent,
          member,
          unit: use.unit,
          revision: use.revision_level,
          counts: new Map(),
          paths: new Map(),
        });
      const group = groups.get(key);
      const position = ref(use.projectId, use.parentId);
      group.counts.set(
        position,
        (group.counts.get(position) || 0) + use.quantity,
      );
      // Trace this actual path. Joining every parent to every use of an
      // identically numbered subassembly would invent paths on older pins.
      const path = [];
      let row = placements.get(position);
      for (let level = 0; row && level < 20; level++) {
        const ancestor = parts.get(row.parentPartId);
        if (!ancestor) break;
        path.push(ancestor);
        row = placements.get(ref(row.projectId, row.parentId));
      }
      if (path.length)
        group.paths.set(path.map((p) => p.partId).join("/"), path);
    }
  return [...groups.values()].sort((a, b) =>
    a.parent.part_number.localeCompare(b.parent.part_number, undefined, {
      numeric: true,
    }),
  );
}
function link(part) {
  const el = node(
    "a",
    [part.part_number, part.name].filter(Boolean).join(" · "),
  );
  el.href = partHref(part);
  return el;
}
function showUses(source, groups) {
  const list = node("div", "", "component-parents");
  if (!groups.length)
    list.append(node("p", "No active parent assemblies.", "muted"));
  for (const { parent, member, revision, unit, counts, paths } of groups) {
    const row = node("div", "", "component-parent"),
      line = node("div", "", "ui-actions");
    const values = [
      ...new Set([...counts.values()].map((q) => Number(q.toFixed(6)))),
    ].sort((a, b) => a - b);
    line.append(
      link(parent),
      node(
        "span",
        values.join(" or ") +
          (unit === "pcs" ? "" : " " + unit) +
          " per assembly",
      ),
    );
    row.append(line);
    const context = [];
    if (member !== source)
      context.push(
        "Uses " + member.part_number + " · " + member.assemblyBuild?.name,
      );
    if (parent.assemblyConfig) context.push("Template component");
    if (revision) context.push("Uses rev " + revisionLetter(revision));
    if (values.length > 1) context.push("Quantity varies by placement");
    if (context.length) row.append(node("small", context.join(" · "), "muted"));
    if (paths.size) {
      const more = node("details");
      more.append(node("summary", "Higher assemblies (" + paths.size + ")"));
      for (const path of paths.values()) {
        const trail = node("div", "", "ui-actions");
        for (const ancestor of path)
          trail.append(node("span", "↑"), link(ancestor));
        more.append(trail);
      }
      row.append(more);
    }
    list.append(row);
  }
  return list;
}

export function componentPanel(source, groups, count, add) {
  const total = new Set(groups.map((g) => g.parent.partId)).size;
  const panel = section({
    title: "Components",
    role: "components",
    open: !!(count || total),
  });
  const controls = node("div", "", "ui-actions component-directions");
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "Assembly relationships");
  const contains = node("div"),
    used = node("div");
  const pick = (title, show) =>
    readControl(
      button(title, () => toggle(show), { small: true, variant: "quiet" }),
    );
  const children = pick("Contains (" + count + ")", false);
  const parents = pick("Used in (" + total + ")", true);
  function toggle(up) {
    if (up && !used.childElementCount) used.append(showUses(source, groups));
    contains.hidden = up;
    used.hidden = !up;
    children.setAttribute("aria-pressed", String(!up));
    parents.setAttribute("aria-pressed", String(up));
  }
  controls.append(children, parents);
  if (add) controls.append(add);
  panel.body.append(controls, contains, used);
  if (!count)
    contains.append(
      node(
        "p",
        add
          ? "Add the first component to make this part an assembly. Its number stays the same."
          : "No components in this part.",
        "muted",
      ),
    );
  panel.count.textContent =
    "(" +
    count +
    " " +
    (count === 1 ? "line" : "lines") +
    " · " +
    total +
    " " +
    (total === 1 ? "parent" : "parents") +
    ")";
  toggle(!count && !!total);
  return { root: panel.root, body: contains };
}
