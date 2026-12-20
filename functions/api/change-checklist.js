import { projectNumberKey } from "../../assets/project-item-model.js";
import { canonicalJSON, CommandConflict, sha256 } from "./project-command.js";
import { statement } from "./project-state.js";

// Resolve each placement through its company identity. The same item may be
// pinned under several parents, even after its home project was archived.
function relatedItems(partId, definitions, positions) {
  const items = new Map(definitions.map((row) => [row.partId, row]));
  const current = items.get(partId);
  if (!current)
    throw new CommandConflict(
      "Reopen the original part before reviewing the release.",
    );
  const links = new Map();
  function include(row, role) {
    if (!row || row.partId === partId) return;
    const id = row.partId || row.id;
    if (!links.has(id))
      links.set(id, {
        id,
        partId: row.partId || null,
        part_number: row.part_number || "",
        name: row.name,
        level: row.level || null,
        roles: new Set(),
      });
    links.get(id).roles.add(role);
  }
  const placed = new Map(
    positions.map((row) => [row.project_id + "/" + row.id, row]),
  );
  for (const row of positions) {
    const parents = [];
    let parent = row;
    while (parent.parent_id) {
      parent = placed.get(row.project_id + "/" + parent.parent_id);
      if (!parent) break;
      if (parents.length >= 20)
        throw Error("Review the assembly hierarchy before release.");
      parents.push(parent.part_id);
    }
    if (!parent) continue;
    if (row.part_id === partId)
      for (const id of parents) include(items.get(id), "Parent assembly");
    if (parents.includes(partId)) include(items.get(row.part_id), "Component");
  }
  const byNumber = new Map();
  for (const row of definitions) {
    if (
      row.originalProject === current.projectId &&
      row.originalItem === current.itemId
    )
      include(row, "Modification");
    if (
      current.originalProject === row.projectId &&
      current.originalItem === row.itemId
    )
      include(row, "Original part");
    if (row.family && current.family === row.family)
      include(row, "Configuration");
    const key = projectNumberKey(row.part_number);
    // Older workspaces may have duplicate numbers. Do not silently pick one.
    byNumber.set(key, byNumber.has(key) ? null : row);
  }
  for (const row of definitions) {
    for (const op of JSON.parse(row.operations || "[]")) {
      for (const group of [op, ...(op.setups || [])]) {
        for (const detail of group.details || []) {
          if (
            !["fixture", "tool"].includes(detail.kind) ||
            !detail.value?.trim()
          )
            continue;
          const match = byNumber.get(projectNumberKey(detail.value.trim()));
          if (row.partId === partId)
            include(
              match || {
                id: "tool-" + op.id + "-" + group.id + "-" + detail.id,
                name: detail.value,
              },
              detail.kind === "fixture" ? "Fixture" : "Tool or gauge",
            );
          else if (match?.partId === partId)
            include(
              row,
              detail.kind === "fixture"
                ? "Uses this fixture"
                : "Uses this tool",
            );
        }
      }
    }
  }
  return [...links.values()]
    .map(({ roles, ...row }) => ({
      ...row,
      role: [...roles].sort().join(", "),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

async function reviewContext(db, project, item) {
  const owner = project.owner_id;
  const [parts, placements, files, drawings, instructions, settings] =
    await db.batch([
      statement(
        db,
        `SELECT k.part_id AS partId,i.name,i.part_number,i.revision_level AS level,
    i.project_id AS projectId,i.id AS itemId,
    json_extract(i.fields,'$.variant.original.projectId') AS originalProject,
    json_extract(i.fields,'$.variant.original.itemId') AS originalItem,
    json_extract(i.fields,'$.variant.familyId') AS family,
    CASE WHEN instr(i.fields,'"fixture"') OR instr(i.fields,'"tool"')
      THEN json_extract(i.fields,'$.manufacturing.operations') END AS operations
    FROM engine_part_keys k JOIN engine_items i ON i.project_id=k.project_id AND i.id=k.item_id
    WHERE k.owner_id=? AND k.project_id=k.source_project_id AND k.item_id=k.source_item_id`,
        owner,
      ),
      statement(
        db,
        `SELECT o.id,o.project_id,o.parent_id,k.part_id,o.quantity,o.unit
    FROM engine_occurrences o JOIN engine_part_keys k ON k.project_id=o.project_id AND k.item_id=o.item_id
    WHERE k.owner_id=? AND o.removed_at IS NULL AND NOT EXISTS
      (SELECT 1 FROM engine_project_archives a WHERE a.project_id=o.project_id AND a.archived_at IS NOT NULL)
    ORDER BY o.project_id,o.id`,
        owner,
      ),
      statement(
        db,
        "SELECT file_id FROM engine_file_links WHERE project_id=? AND item_id=? AND active=1 ORDER BY file_id",
        project.id,
        item.id,
      ),
      statement(
        db,
        "SELECT file_id FROM engine_media WHERE project_id=? AND item_id=? AND active=1 AND role='drawing' ORDER BY file_id",
        project.id,
        item.id,
      ),
      statement(
        db,
        "SELECT id,title,body,detailed_note,photo_ids,parent_id,sort_order FROM engine_steps WHERE project_id=? AND item_id=? AND retired_at IS NULL ORDER BY id",
        project.id,
        item.id,
      ),
      db.prepare("SELECT value FROM website_settings WHERE id='global'"),
    ]);
  return {
    parts: parts.results,
    placements: placements.results,
    files: files.results,
    drawings: drawings.results,
    instructions: instructions.results,
    settings: JSON.parse(settings.results[0]?.value || "{}"),
  };
}

export async function buildChecklist(db, project, item, scope) {
  const accepted = scope.records
    .filter((row) => row.state === "accepted")
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!accepted.length) return null;
  const { parts, placements, files, drawings, instructions, settings } =
    await reviewContext(db, project, item);
  const related = relatedItems(scope.partId, parts, placements);
  const rows = [];
  const add = (id, label) => rows.push({ id, label });
  if (item.kind === "part") {
    add("model", "SolidWorks model");
    add("drawing", "Drawing");
    add("pdf", "Drawing PDF");
  } else if (item.kind === "code") {
    add("source", "Software source");
    add("build", "Build or firmware");
  } else add("document", "Document");
  if (instructions.length) add("instructions", "Assembly instructions");
  if (item.fields?.manufacturing?.operations?.length)
    add("setup", "Manufacturing setup and CAM references");
  if (related.length) add("related", "Related parts and tooling");
  if (item.kind === "part") {
    if (settings.showInventory !== false) add("stock", "Stock on hand");
    add(
      "orders",
      settings.showPurchasing === false
        ? "Open work orders"
        : "Open work and purchase orders",
    );
  }
  add("notifications", "Notifications");
  // Exclude upload-only tokens, checklist saves and unrelated projects. A
  // changed design, review scope, owner or accepted plan needs fresh answers.
  const changeIds = accepted.map((row) => row.id);
  const reviewed = new Set([scope.partId, ...related.map((r) => r.partId)]);
  const version = await sha256(
    canonicalJSON({
      rows,
      related,
      changeIds,
      ownerId: scope.ownerId,
      changes: accepted.map((row) =>
        row.history.filter((event) => event.action !== "checklist"),
      ),
      item,
      files,
      drawings,
      instructions,
      placements: placements.filter((row) => reviewed.has(row.part_id)),
    }),
  );
  return { rows, related, changeIds, version };
}

function choices(input, rows, values, partial, label) {
  if (!input || Array.isArray(input) || typeof input !== "object")
    throw Error("Review " + label + ".");
  const ids = new Set(rows.map((row) => row.id));
  if (Object.keys(input).some((key) => !ids.has(key)))
    throw new CommandConflict(
      "The checklist changed. Reopen it and review the new items.",
    );
  const result = {};
  for (const { id } of rows) {
    if (partial && !Object.hasOwn(input, id)) continue;
    if (!values.includes(input[id]))
      throw Error("Complete " + label + " before releasing.");
    result[id] = input[id];
  }
  return result;
}

export function normalizeChecklist(scope, body, partial = false) {
  const form = scope.checklist;
  const given = body.checklist;
  if (!form || !given || form.version !== given.version)
    throw new CommandConflict(
      "The release checklist changed. Reopen it and check these items again.",
    );
  const answers = choices(
    given.answers,
    form.rows,
    partial ? ["yes", "no", "progress"] : ["yes", "no"],
    partial,
    "each checklist row",
  );
  const impacts = choices(
    given.impacts,
    form.related,
    ["affected", "unaffected"],
    partial,
    "the related item review",
  );
  return { version: form.version, answers, impacts };
}

export function confirmChecklist(scope, body) {
  const saved = normalizeChecklist(scope, body);
  const { rows, related, changeIds } = scope.checklist;
  const requests = [];
  for (const part of related) {
    if (!part.partId || saved.impacts[part.id] !== "affected") continue;
    const request = scope.linkedRequests?.find(
      (row) =>
        row.partId === part.partId &&
        changeIds.includes(row.fromChangeId) &&
        ["requested", "details", "accepted", "released"].includes(row.state),
    );
    if (!request)
      throw Error(
        "Open a linked change request for " +
          part.part_number +
          " before releasing.",
      );
    requests.push({
      partId: part.partId,
      changeId: request.changeId,
      fromChangeId: request.fromChangeId,
    });
  }
  return {
    ...saved,
    rows,
    related,
    requests,
    ownerId: scope.ownerId,
    owner:
      scope.people.find((row) => row.id === scope.ownerId)?.name ||
      "Part owner",
    changeIds,
  };
}
