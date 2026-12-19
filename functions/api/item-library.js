import { projectNumberKey } from "../../assets/project-item-model.js";
import {
  commitProjectCommand,
  replayProjectCommand,
  sha256,
} from "./project-command.js";
import { statement, ownedProject } from "./project-state.js";
import { createItem } from "./project-workspace-commands.js";
import { configuredOwner } from "./website-settings.js";

const visible = `p.owner_id=? AND p.restore_job_id IS NULL
  AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)`;
const projectsSQL = `SELECT p.id,p.name,p.revision,p.prefix,p.digits,n.project_number,
  EXISTS(SELECT 1 FROM engine_library_spaces ls WHERE ls.project_id=p.id) AS space
  FROM engine_projects p JOIN engine_project_numbers n ON n.project_id=p.id
  WHERE ${visible} ORDER BY p.name COLLATE NOCASE,p.id`;
const revisionOf = (projects) =>
  sha256(JSON.stringify(projects.map(({ id, revision }) => [id, revision])));

export async function libraryRevision(db, ownerId) {
  return revisionOf((await statement(db, projectsSQL, ownerId).all()).results);
}

// Project snapshots hold engineering data at the revision used. Group all
// placements by source identity, never by name, number or a project-local ID.
export async function libraryDirectory(db, ownerId, projectId = null) {
  const [headers, definitions, locations] = await db.batch([
    statement(db, projectsSQL, ownerId),
    statement(
      db,
      `SELECT i.project_id AS projectId,i.id AS itemId,i.part_number,
      i.name,i.short_name,i.kind,i.is_tool,i.is_assembly,i.revision_level,
      l.source_project_id,l.source_item_id,l.source_revision
      FROM engine_items i JOIN engine_projects p ON p.id=i.project_id
      LEFT JOIN engine_item_links l ON l.project_id=i.project_id AND l.item_id=i.id
      WHERE ${visible} ORDER BY i.part_number COLLATE NOCASE, i.id`,
      ownerId,
    ),
    statement(
      db,
      `SELECT o.project_id AS projectId,o.item_id AS itemId,
      o.id AS occurrenceId,o.quantity,o.unit,o.removed_at
      FROM engine_occurrences o JOIN engine_projects p ON p.id=o.project_id
      WHERE ${visible} ORDER BY o.removed_at IS NOT NULL,o.sort_order,o.id`,
      ownerId,
    ),
  ]);
  const projects = new Map(headers.results.map((p) => [p.id, p]));
  const items = new Map(),
    links = [],
    numbers = new Map();
  const key = (p, i) => p + "/" + i;
  const all = new Map();
  for (const row of definitions.results) {
    const { source_project_id, source_item_id, source_revision, ...item } = row;
    const id = key(item.projectId, item.itemId);
    all.set(id, row);
    if (source_item_id) {
      if (item.projectId === projectId)
        links.push({
          project_id: projectId,
          item_id: item.itemId,
          source_project_id,
          source_item_id,
          source_revision,
        });
      continue;
    }
    const origin = projects.get(item.projectId);
    const number = projectNumberKey(item.part_number);
    numbers.set(number, (numbers.get(number) || 0) + 1);
    items.set(id, {
      ...item,
      is_tool: !!item.is_tool,
      is_assembly: !!item.is_assembly,
      standalone: !!origin.space,
      sourceProjectName: origin.space ? "" : origin.name,
      sourceProjectNumber: origin.space ? null : origin.project_number,
      occurrenceId: null,
      archived: false,
      uses: [],
    });
  }
  for (const { removed_at, ...use } of locations.results) {
    const id = key(use.projectId, use.itemId),
      row = all.get(id);
    if (!row) continue;
    const item = items.get(
      row.source_item_id ? key(row.source_project_id, row.source_item_id) : id,
    );
    if (!item) continue;
    if (!row.source_item_id && !item.occurrenceId) {
      item.occurrenceId = use.occurrenceId;
      item.archived = removed_at !== null;
    }
    const project = projects.get(use.projectId);
    if (removed_at === null && !project.space)
      item.uses.push({
        ...use,
        projectName: project.name,
        revision_level: row.revision_level,
      });
  }
  for (const item of items.values())
    item.numberConflict = numbers.get(projectNumberKey(item.part_number)) > 1;
  return {
    items: [...items.values()],
    projects: headers.results.filter((p) => !p.space),
    libraryLinks: links,
    librarySpace: !!projects.get(projectId)?.space,
    libraryRevision: await revisionOf(headers.results),
  };
}

// A private storage namespace keeps native files, drawings, revisions, and
// backups available even when the part has never belonged to a project.
async function standaloneSpace(db, ownerId) {
  const lookup = () =>
    statement(
      db,
      "SELECT project_id FROM engine_library_spaces WHERE owner_id=?",
      ownerId,
    ).first();
  let space = await lookup();
  if (!space) {
    const projectId = crypto.randomUUID(),
      owner_name = await configuredOwner(db);
    try {
      await commitProjectCommand(
        db,
        {
          projectId,
          actorId: ownerId,
          operationId: crypto.randomUUID(),
          expectedRevision: null,
          payload: { type: "create-library" },
        },
        (w) => {
          w.require(
            "NOT EXISTS(SELECT 1 FROM engine_library_spaces WHERE owner_id=?)",
            ownerId,
          );
          w.insert("engine_projects", {
            id: projectId,
            owner_id: ownerId,
            name: "Items",
            prefix: "IT",
            digits: 4,
            owner_name,
            revision: w.revision,
            created_at: w.createdAt,
          });
          w.insert("engine_library_spaces", {
            project_id: projectId,
            owner_id: ownerId,
          });
          return { projectId };
        },
      );
    } catch (error) {
      if (error.status !== 409) throw error;
    }
    space = await lookup();
    if (!space) throw Error("Reopen Items and try again.");
  }
  return ownedProject(db, space.project_id, ownerId);
}

export async function createStandalone(db, ownerId, body) {
  const { operationId, expectedRevision, ...data } = body;
  if (
    expectedRevision !== null ||
    data.parentId ||
    !data.details ||
    data.details.is_assembly
  )
    throw Error("Create a standalone item without a project or parent.");
  const project = await standaloneSpace(db, ownerId),
    projectId = project.id;
  const input = {
    projectId,
    actorId: ownerId,
    operationId,
    expectedRevision: project.revision,
    payload: { method: "POST", path: "/api/project-engine/library", data },
  };
  const prior = await replayProjectCommand(db, input);
  const result = prior
    ? prior.result
    : await createItem(db, input, project, {
        details: data.details,
        assignNumber: data.assignNumber,
        confirmDuplicateName: data.confirmDuplicateName,
      });
  return { ...result, projectId };
}
