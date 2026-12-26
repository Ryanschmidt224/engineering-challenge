import { projectNumber } from "../../assets/project-identity.js";
import { revisionLetter } from "../../assets/project-presentation.js";
import { libraryDirectory, libraryRevision } from "./item-library.js";
import { CommandConflict } from "./project-command.js";
import { statement } from "./project-state.js";

const visible = `p.owner_id=? AND p.restore_job_id IS NULL
  AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)`;

// Use the setup, including work-order setups. An order has a frozen route
// and its own operator. Neither that route nor a project pin owns the setup.
const setupRows = `SELECT i.project_id AS projectId,i.id AS itemId,
  json_extract(op.value,'$.id') AS operationId,
  json_extract(op.value,'$.title') AS name,
  coalesce(json_extract(op.value,'$.assigneeId'),'') AS assigneeId,
  coalesce(json_extract(op.value,'$.assignee'),'') AS assignedTo,
  coalesce(json_extract(op.value,'$.department'),'') AS department
  FROM engine_projects p JOIN engine_items i ON i.project_id=p.id
  LEFT JOIN engine_selections s ON s.project_id=i.project_id AND s.id=i.id
  JOIN json_each(i.fields,'$.manufacturing.operations') op
  WHERE ${visible} AND i.kind='part'
    AND NOT EXISTS(SELECT 1 FROM engine_item_links l
      WHERE l.project_id=i.project_id AND l.item_id=i.id)
    AND coalesce(json_extract(i.fields,'$.supply'),
      CASE WHEN s.id IS NULL THEN 'made' ELSE 'purchased' END)='made'
    AND trim(json_extract(op.value,'$.title'))<>''
  ORDER BY i.part_number COLLATE NOCASE,i.project_id,i.id,op.key`;

function projectUses(item, projects) {
  // An owner can have several parent assemblies in one storage area.
  // Resolve each by its own number and ID, never by that storage name.
  const parents = new Map();
  for (const use of item.uses) {
    const parent = use.parentPartId
      ? {
          parentPartId: use.parentPartId,
          number: use.parentNumber || "",
          name: use.parentName,
        }
      : projects.get(use.projectId);
    if (!parent) continue;
    const { number, name } = parent;
    parents.set(use.parentPartId || use.projectId, {
      projectId: use.projectId,
      ...(use.parentPartId && { parentPartId: use.parentPartId }),
      number,
      name,
    });
  }
  return [...parents.values()].sort((a, b) =>
    a.number.localeCompare(b.number, "en", { numeric: true }),
  );
}

export async function companySources(db, ownerId) {
  const library = await libraryDirectory(db, ownerId);
  const [headers, setups] = await db.batch([
    statement(
      db,
      `SELECT p.id,p.revision,p.owner_name,
        json_extract(p.overview,'$.developmentTest.parentId') AS parentId
        FROM engine_projects p WHERE ${visible}`,
      ownerId,
    ),
    statement(db, setupRows, ownerId),
  ]);
  // A concurrent edit could otherwise pair a changed owner or setup with
  // stale placements. This also covers the hidden storage for standalone parts.
  if ((await libraryRevision(db, ownerId)) !== library.libraryRevision)
    throw new CommandConflict(
      "The project list changed. Refresh and try again.",
    );

  const origins = new Map(headers.results.map((row) => [row.id, row]));
  const projects = library.projects.map((project) => ({
    kind: "project",
    projectId: project.id,
    itemId: "",
    operationId: "",
    number: projectNumber(project),
    name: project.name,
    revision: "",
    uses: [],
    ownerName: origins.get(project.id).owner_name,
    projectRevision: project.revision,
  }));
  const byProject = new Map(projects.map((row) => [row.projectId, row]));
  for (const row of projects) {
    const parent = origins.get(row.projectId).parentId;
    if (parent !== row.projectId && byProject.has(parent))
      row.parentProjectId = parent;
  }

  const parts = [],
    originals = new Map();
  for (const item of library.items) {
    if (item.archived && !item.uses.length) continue;
    const workshopOnly = item.projectId === null;
    // A site-wide product can refer to another owner's private definition.
    // The directory withholds membershipRevision for these foreign sources.
    if (workshopOnly && !item.membershipRevision) continue;
    const row = {
      kind: "part",
      projectId: item.projectId || "",
      itemId: item.itemId,
      partId: item.partId,
      operationId: "",
      occurrenceId: item.occurrenceId,
      number: item.part_number,
      name: item.name,
      revision: workshopOnly
        ? String(item.revision_level)
        : revisionLetter(item.revision_level),
      uses: projectUses(item, byProject),
      ownerName: "",
      projectRevision: workshopOnly
        ? item.membershipRevision
        : origins.get(item.projectId).revision,
      partKind: item.kind,
      isTool: item.is_tool,
      isAssembly: item.is_assembly,
      standalone: item.standalone,
      workshopOnly,
      productId: item.productId || "",
      workshopListed: !!item.workshopListed,
      stock: item.stock || [],
      numberConflict: item.numberConflict,
      needsReview: item.numberConflict,
      reviewReason: item.numberConflict ? "Duplicate part number" : "",
    };
    parts.push(row);
    if (!workshopOnly) originals.set(row.projectId + "/" + row.itemId, row);
  }

  const operations = [];
  for (const operation of setups.results) {
    const part = originals.get(operation.projectId + "/" + operation.itemId);
    if (!part) continue;
    operations.push({
      ...operation,
      kind: "operation",
      partId: part.partId,
      occurrenceId: part.occurrenceId,
      number: part.number,
      partName: part.name,
      revision: part.revision,
      uses: part.uses,
      ownerName: "",
      projectRevision: part.projectRevision,
    });
  }
  return { projects, parts, operations };
}
