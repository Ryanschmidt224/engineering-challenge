import { asAssembly } from "../../assets/project-identity.js";
import { isPartsOwner } from "./part-migration-store.js";
import { partsOnlySQL } from "./part-storage.js";
import { changeCounts, countIndex } from "./change-index.js";
import { operationNotesSQL } from "./operation-instructions.js";
import { directoryReleases, releaseLookup } from "./release-directory.js";
import { prepareListing } from "./workshop-membership.js";
import { projectNumberKey } from "../../assets/project-item-model.js";
import { catalogItem, directorySources } from "./item-library-catalog.js";
import { attachLibraryStock } from "./item-library-stock.js";
import { projectTree } from "../../assets/project-tree-model.js";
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
// Follow the part gallery in index order (photos before legacy pictures).
// A copied Workshop selection is a private project file, even after the source
// listing changes. CROSS JOIN walks the short document list first so each file
// uses a primary-key lookup instead of scanning the project's full file list.
const displayable = `f.state='ready' AND f.content_type IN
  ('image/jpeg','image/png','image/webp','image/gif','image/avif')`;
const partCover = `CASE WHEN l.source_item_id IS NULL THEN coalesce(
  (SELECT m.file_id FROM engine_media m
   JOIN engine_files f ON f.project_id=m.project_id AND f.id=m.file_id
   WHERE m.project_id=i.project_id AND m.item_id=i.id
     AND m.role IN ('photo','picture') AND m.active=1 AND ${displayable}
   ORDER BY m.role,m.sort_order,m.id LIMIT 1),
  CASE WHEN s.snapshot IS NOT NULL THEN
    (SELECT f.id FROM json_each(s.snapshot,'$.documents') d CROSS JOIN engine_files f
     WHERE d.type='object' AND json_extract(d.value,'$.kind')='photo'
       AND f.project_id=i.project_id AND f.id=json_extract(d.value,'$.file_id') AND ${displayable}
     ORDER BY d.key LIMIT 1)
  END) END AS cover_file_id`;
const projectsSQL = `SELECT p.id,p.name,p.revision,p.prefix,p.digits,n.project_number,
  (SELECT archived_at FROM engine_project_archives a WHERE a.project_id=p.id) AS archived_at,
  ${partsOnlySQL()} AS converted,
  EXISTS(SELECT 1 FROM engine_library_spaces ls WHERE ls.project_id=p.id) AS space
  FROM engine_projects p JOIN engine_project_numbers n ON n.project_id=p.id
  WHERE ${visible} ORDER BY p.name COLLATE NOCASE,p.id`;
const revisionOf = (projects) =>
  // Ownership conversion changes every placement's meaning without rewriting
  // the engineering revision that an issued work order still references.
  sha256(
    JSON.stringify(
      projects.map(({ id, revision, converted }) => [id, revision, converted]),
    ),
  );

export async function libraryRevision(db, ownerId) {
  return revisionOf((await statement(db, projectsSQL, ownerId).all()).results);
}

// Restored projects can reuse local placement IDs. Resolve each parent in its
// own tree, using the same archive and quantity rules as the project BOM.
function libraryTrees(definitions, locations) {
  const group = (rows) => Map.groupBy(rows, (row) => row.projectId);
  const byProject = group(definitions),
    trees = new Map();
  for (const [id, placements] of group(locations))
    trees.set(id, projectTree(byProject.get(id), placements));
  return trees;
}

// Walk active placements in feature tree order. A pinned assembly's label,
// identity and parent belong to its destination project, even after a rename.
function directComponents(tree, parentId) {
  if (!tree) return [];
  return (tree.children.get(parentId) || []).filter(tree.active).map((row) => ({
    partId: tree.definitions.get(row.item_id).partId,
    quantity: row.quantity,
    unit: row.unit,
  }));
}

function assemblyDestinations(tree) {
  const assemblies = [];
  function visit(parentId) {
    for (const row of tree.children.get(parentId) || []) {
      const item = tree.definitions.get(row.item_id);
      if (!item.is_assembly || !tree.active(row)) continue;
      assemblies.push({
        id: row.id,
        parentId,
        itemId: item.id,
        part_number: item.part_number,
        name: item.name,
      });
      visit(row.id);
    }
  }
  if (tree) visit(null);
  return assemblies;
}

// Project snapshots hold engineering data at the revision used. Group all
// placements by source identity, never by name, number or a project-local ID.
export async function libraryDirectory(db, ownerId, projectId = null) {
  // Only Items needs stock and catalog rows. A project workspace also reads
  // this directory for item lookup and has its own revision/cache boundary.
  const sources =
    projectId === null ? await directorySources(db, ownerId) : null;
  // Match the private source only on an owner's visible definitions. Never
  // project a Workshop product's originating project/item IDs to other users.
  const membership = sources?.membership;
  // Collect promotion IDs once for this owner. An EXISTS check per assembly
  // would repeatedly scan the same workspace history on older databases.
  const [headers, definitions, locations, released, openChanges, ...extra] =
    await db.batch([
      statement(db, projectsSQL, ownerId),
      statement(
        db,
        `SELECT i.project_id AS projectId,i.id,k.part_id AS partId,i.part_number,
      i.name,i.short_name,i.kind,i.is_tool,i.is_assembly,i.revision_level,
      json_extract(i.fields,'$.variant') AS variant_json,
      json_extract(i.fields,'$.assemblyConfig') AS assembly_config,
      json_extract(i.fields,'$.assemblyBuild') AS assembly_build,
      CASE WHEN i.is_assembly=1 THEN (i.project_id,i.id) IN (
        SELECT e.project_id,e.item_id FROM engine_projects p
        CROSS JOIN engine_events e WHERE ${visible}
          AND e.project_id=p.id AND e.type='component_parent'
      ) END AS promoted,
      EXISTS(SELECT 1 FROM engine_events e WHERE e.project_id=i.project_id AND e.item_id=i.id AND e.type='part_release_imported') AS imported,
      ${
        sources
          ? `s.product_id,s.family_id,${partCover},
        coalesce(json_extract(i.fields,'$.manufacturer'),'') AS manufacturer,
        coalesce(json_extract(i.fields,'$.mpn'),'') AS mpn,`
          : ""
      }
      ${membership ? "w.id AS library_product_id," : ""}
      CASE WHEN l.source_item_id IS NOT NULL AND i.project_id=? THEN
        (SELECT json_object('partNotes',coalesce(json_extract(src.fields,'$.manufacturing.partNotes'),''),
                            'operationNotes',json(${operationNotesSQL}))
         FROM engine_items src WHERE src.project_id=k.source_project_id AND src.id=k.source_item_id)
      END AS pin_notes,
      l.source_project_id,l.source_item_id,l.source_revision
      FROM engine_items i JOIN engine_projects p ON p.id=i.project_id
      JOIN engine_part_keys k ON k.project_id=i.project_id AND k.item_id=i.id AND k.owner_id=p.owner_id
      LEFT JOIN engine_item_links l ON l.project_id=i.project_id AND l.item_id=i.id
      ${sources ? "LEFT JOIN engine_selections s ON s.project_id=i.project_id AND s.id=i.id" : ""}
      ${membership ? "LEFT JOIN workshop_products w ON w.library_project_id=i.project_id AND w.library_item_id=i.id" : ""}
      WHERE ${visible} ORDER BY i.part_number COLLATE NOCASE, i.id`,
        ownerId,
        projectId,
        ownerId,
      ),
      statement(
        db,
        `SELECT o.project_id AS projectId,o.item_id,o.id,o.parent_id,
      o.quantity,o.unit,o.removed_at,o.sort_order
      FROM engine_occurrences o JOIN engine_projects p ON p.id=o.project_id
      WHERE ${visible} ORDER BY o.removed_at IS NOT NULL,o.sort_order,o.id`,
        ownerId,
      ),
      directoryReleases(db, ownerId, projectId),
      changeCounts(db, ownerId),
      ...(sources?.balances ? [sources.balances] : []),
      ...(sources?.catalog ? [sources.catalog] : []),
      ...(sources?.transfers ? [sources.transfers] : []),
      // Match the design selector on Development without sending prototype
      // records or counting them as production parts.
      ...(sources
        ? [
            statement(
              db,
              "SELECT json_array_length(payload, '$.spaces') AS count FROM development_workspaces WHERE owner=? AND json_valid(payload)",
              ownerId,
            ),
          ]
        : []),
    ]);
  const changes = countIndex(openChanges.results);
  const releases = releaseLookup(released.results);
  const developmentCount = sources
    ? (extra.pop().results[0]?.count ?? 0)
    : null;
  const balances = sources?.balances ? extra.shift().results : [];
  const catalog = new Map();
  if (sources?.catalog) {
    const local = new Set();
    for (const row of definitions.results)
      if (row.library_product_id && !row.source_item_id)
        local.add(row.library_product_id);
    const products = extra.shift().results;
    for (const { hasSource, attachment_id, ...product } of products) {
      if (attachment_id) product.coverAttachmentId = attachment_id;
      product.workshopListed = !!product.workshopListed;
      if (!hasSource || local.has(product.productId))
        product.membershipRevision =
          product.productId + ":" + product.expectedProductRevision;
      catalog.set(product.productId, product);
    }
  }
  const represented = new Set();
  // Handle an account with no original definitions too. A first, empty
  // account has no header from which to infer its directory mode.
  const partsOnly = headers.results.length
    ? !!headers.results[0].converted
    : await isPartsOwner(db, ownerId);
  const projects = new Map(
    headers.results.map(({ converted, ...p }) => [
      p.id,
      { ...p, space: converted || p.space },
    ]),
  );
  const items = new Map(),
    links = [],
    manufacturingNotes = {},
    numbers = new Map();
  const key = (p, i) => p + "/" + i;
  const trees = libraryTrees(definitions.results, locations.results);
  const pinned = new Set(
    definitions.results
      .filter((row) => row.source_item_id)
      .map((row) => row.partId),
  );
  const destinations = [...projects.values()].filter(
    (p) => !p.space && !p.archived_at,
  );
  if (sources)
    for (const project of destinations) {
      const tree = trees.get(project.id);
      project.assemblies = assemblyDestinations(tree);
      project.components = directComponents(tree, null);
    }
  for (const row of definitions.results) {
    const {
      id,
      source_project_id,
      source_item_id,
      source_revision,
      pin_notes,
      variant_json,
      assembly_config,
      assembly_build,
      promoted,
      imported,
      product_id,
      family_id,
      cover_file_id,
      library_product_id,
      ...item
    } = row;
    if (source_item_id) {
      if (item.projectId === projectId) {
        // A pin keeps its release and project-specific setup. Its live shop
        // notes and editing token come from the source in the same DB batch.
        const notes = JSON.parse(pin_notes);
        manufacturingNotes[id] = {
          partNotes: notes?.partNotes ?? "",
          ...(notes &&
            Object.keys(notes.operationNotes).length && {
              operationNotes: notes.operationNotes,
            }),
          notesRevision: projects.get(source_project_id).revision,
        };
        links.push({
          project_id: projectId,
          item_id: id,
          source_project_id,
          source_item_id,
          source_revision,
          ...(releases.has(key(source_project_id, source_item_id)) && {
            release:
              releases.get(
                key(source_project_id, source_item_id) + "/" + source_revision,
              ) || null,
          }),
        });
      }
      continue;
    }
    // Keep distinct saved part numbers and the snapshots that belong to
    // them. A live catalog entry is additional navigation, not a new copy.
    const origin = projects.get(item.projectId);
    if (sources && item.kind === "part") {
      const product = catalog.get(library_product_id || product_id);
      if (
        origin.space &&
        !family_id &&
        !product_id &&
        !item.is_tool &&
        !variant_json &&
        !origin.archived_at
      )
        item.destinationRevision = origin.revision;
      item.workshopListed = false;
      if (product && (library_product_id || product.familyId === family_id)) {
        Object.assign(item, product);
        represented.add(product.productId);
      } else if (!library_product_id && !family_id && !product_id) {
        // A retired product or family-only selection still owns its link.
        // Only a truly unlinked original can create a new catalog entry.
        item.membershipRevision = origin.revision;
      }
      // Keep the actual selection distinct from a Workshop listing of the
      // native part. Retired catalog sources need individual review.
      if (
        !assembly_config &&
        sources.inventoryVisible &&
        (!product_id || product_id === item.productId)
      )
        item.tracking = {
          revision: origin.revision,
          unit: "pcs",
          productId: product_id || "",
          familyId: family_id || "",
        };
    }
    const number = projectNumberKey(item.part_number);
    numbers.set(number, (numbers.get(number) || 0) + 1);
    items.set(key(item.projectId, id), {
      ...item,
      itemId: id,
      ...(cover_file_id && { coverFileId: cover_file_id }),
      ...(changes.has(key(item.projectId, id)) && {
        changeCounts: changes.get(key(item.projectId, id)),
      }),
      ...(imported &&
        !releases.has(key(item.projectId, id)) && { importedRelease: true }),
      ...(releases.has(key(item.projectId, id)) && {
        release: releases.get(key(item.projectId, id)),
      }),
      ...(assembly_config && {
        assemblyConfig: assemblySummary(JSON.parse(assembly_config)),
      }),
      ...(assembly_build && { assemblyBuild: JSON.parse(assembly_build) }),
      ...(variant_json ? { variant: JSON.parse(variant_json) } : {}),
      is_tool: !!item.is_tool,
      is_assembly: !!item.is_assembly,
      standalone: !!(origin.space || origin.archived_at),
      sourceProjectName: origin.space || origin.archived_at ? "" : origin.name,
      sourceProjectNumber:
        origin.space || origin.archived_at ? null : origin.project_number,
      occurrenceId: null,
      archived: false,
      uses: [],
    });
  }
  for (const [id, product] of catalog) {
    if (!represented.has(id)) {
      const item = catalogItem(product);
      if (sources.inventoryVisible && item.membershipRevision)
        item.tracking = { revision: null, unit: "pcs", productId: id };
      items.set(key(null, id), item);
    }
  }
  if (sources?.transfers) {
    const unplaced = new Map();
    for (const { ref, id, name } of extra.shift().results) {
      const [, project, itemId] = JSON.parse(ref);
      const item = items.get(key(project || null, itemId));
      // A site-wide Workshop listing can reference another owner's part.
      if (item && (project || item.membershipRevision))
        item.partOwner = { id, name };
      else if (!project && !item) unplaced.set(itemId, { id, name });
    }
    // The first placement can be viewed before Responsibilities indexes
    // its new source key. Mirror that handoff only for one unclaimed original.
    if (unplaced.size) {
      const matches = Map.groupBy(
        [...items.values()].filter(
          (item) => item.projectId && unplaced.has(item.productId),
        ),
        (item) => item.productId,
      );
      const candidates = [...matches.values()]
        .filter((rows) => rows.length === 1 && !rows[0].partOwner)
        .map(([item]) => item);
      if (candidates.length) {
        const refs = candidates.map((item) =>
          JSON.stringify(["part", item.projectId, item.itemId, ""]),
        );
        const { results } = await statement(
          db,
          `SELECT r.source_key FROM company_records r
          JOIN company_workspaces w ON w.id=r.workspace_id
          WHERE w.administrator_id=? AND r.source_key IN (SELECT value FROM json_each(?))`,
          ownerId,
          JSON.stringify(refs),
        ).all();
        const indexed = new Set(results.map((r) => r.source_key));
        candidates.forEach((item, i) => {
          if (!indexed.has(refs[i]))
            item.partOwner = unplaced.get(item.productId);
        });
      }
    }
  }
  for (const placement of locations.results) {
    const {
        projectId,
        item_id: itemId,
        id: occurrenceId,
        quantity,
        unit,
      } = placement,
      tree = trees.get(projectId),
      row = tree.definitions.get(itemId);
    const item = items.get(
      row.source_item_id
        ? key(row.source_project_id, row.source_item_id)
        : key(projectId, itemId),
    );
    if (!item) continue;
    const active = tree.active(placement);
    if (
      !row.source_item_id &&
      (!item.occurrenceId ||
        (active &&
          (occurrenceId === item.assemblyBuild?.occurrenceId ||
            occurrenceId === item.assemblyConfig?.rootId)) ||
        (item.archived && active) ||
        (active &&
          item.occurrenceId !== item.assemblyConfig?.rootId &&
          item.occurrenceId !== item.assemblyBuild?.occurrenceId &&
          !placement.parent_id &&
          projects.get(projectId)?.space &&
          tree.placements.get(item.occurrenceId)?.parent_id))
    ) {
      item.occurrenceId = occurrenceId;
      item.archived = !active;
      if (item.tracking) item.tracking.unit = unit;
    }
    const project = projects.get(projectId);
    if (
      active &&
      (!project.space || placement.parent_id) &&
      !project.archived_at
    ) {
      const parent =
        placement.parent_id &&
        tree.definitions.get(tree.placements.get(placement.parent_id).item_id);
      const use = {
        projectId,
        itemId,
        occurrenceId,
        ...((sources || partsOnly) && {
          parentId: placement.parent_id,
          ...(parent && {
            parentName: parent.name,
            ...(project.space && {
              parentPartId: parent.partId,
              parentNumber: parent.part_number,
            }),
          }),
          sortOrder: placement.sort_order,
        }),
        // Used in needs both IDs to follow the actual branch of a shared
        // subassembly. Read labels from the directory already in the editor.
        ...(!sources &&
          parent && {
            parentId: placement.parent_id,
            parentPartId: parent.partId,
          }),
        quantity,
        // Show what one immediate parent consumes. A historical build
        // quantity at the storage root must never multiply a Parts BOM.
        effectiveQuantity: partsOnly ? quantity : tree.total(placement),
        unit,
        projectName: project.space ? parent.name : project.name,
        revision_level: row.revision_level,
      };
      item.uses.push(use);
      // A previously pinned copy can still use a product that the original
      // has since replaced. Its saved selection remains discoverable.
      if (row.source_item_id && row.product_id)
        items.get(key(null, row.product_id))?.uses.push(use);
    }
  }
  for (const item of items.values()) {
    if (item.projectId === null) continue;
    // Read the same source occurrence that the Parts editor opens. Imported
    // copies retain their own frozen tree and must not inflate this count.
    const tree = trees.get(item.projectId);
    if (sources && item.occurrenceId && !item.archived) {
      item.components = directComponents(tree, item.occurrenceId);
    }
    // Archive can leave child rows pointing at this parent. The structural
    // flag must remain true so undo and restore can safely put them back.
    // Only automatically promoted originals derive their visible type from
    // active components. An explicitly created empty assembly stays one.
    if (
      tree?.definitions.get(item.itemId)?.promoted &&
      item.occurrenceId &&
      !item.archived
    ) {
      item.effectiveAssembly = (
        tree.children.get(item.occurrenceId) || []
      ).some((row) => {
        const child = tree.definitions.get(row.item_id);
        return tree.active(row) && child.kind === "part" && !child.is_tool;
      });
    }
    if (item.archived && pinned.has(item.partId)) {
      item.detached = true;
      item.archived = false;
    }
    item.numberConflict = numbers.get(projectNumberKey(item.part_number)) > 1;
    if (item.archived || item.detached || !item.occurrenceId)
      delete item.destinationRevision;
    if (item.is_assembly || item.archived || !item.occurrenceId)
      delete item.membershipRevision;
  }
  if (balances.length)
    attachLibraryStock(definitions.results, items, key, balances);
  return {
    ...(sources && {
      inventoryVisible: sources.inventoryVisible,
      visibility: sources.visibility,
      developmentCount,
    }),
    items: [...items.values()],
    projects: destinations,
    libraryLinks: links,
    ...(links.length && { manufacturingNotes }),
    ...(partsOnly && { partsOnly }),
    librarySpace: !!projects.get(projectId)?.space,
    libraryRevision: await revisionOf(headers.results),
  };
}

// A private storage namespace keeps native files, drawings, revisions, and
// backups available even when the part has never belonged to a project.
export async function standaloneSpace(db, ownerId, env) {
  const lookup = () =>
    statement(
      db,
      "SELECT project_id FROM engine_library_spaces WHERE owner_id=?",
      ownerId,
    ).first();
  let space = await lookup();
  if (!space) {
    const projectId = crypto.randomUUID(),
      owner = await configuredOwner(db, env, ownerId);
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
          owner.guard(w);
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
            owner_name: owner.name,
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

export async function createStandalone(db, ownerId, body, env) {
  const { operationId, expectedRevision, ...data } = body;
  if (
    expectedRevision !== null ||
    data.parentId ||
    !data.details ||
    (data.details.is_assembly && data.developmentRelease !== true)
  )
    throw Error("Create a standalone item without a project or parent.");
  const project = await standaloneSpace(db, ownerId, env),
    projectId = project.id;
  const input = {
    projectId,
    actorId: ownerId,
    operationId,
    expectedRevision: project.revision,
    payload: { method: "POST", path: "/api/project-engine/library", data },
  };
  const prior = await replayProjectCommand(db, input);
  if (prior) return { ...prior.result, projectId };
  const listing =
    data.workshop === undefined || data.workshop === false
      ? null
      : await prepareListing(db, data.details, data.workshop);
  const result = await createItem(
    db,
    input,
    project,
    {
      details: listing?.details ?? data.details,
      assignNumber: data.assignNumber,
      ...(data.assignNumber !== false && { numberSeries: "general" }),
      confirmDuplicateName: data.confirmDuplicateName,
    },
    {
      listing,
      releaseVersion: data.developmentRelease === true ? operationId : null,
    },
  );
  return { ...result, projectId };
}

// A directory needs links to each concrete assembly. The full option matrix
// and operation IDs are loaded only with the master editor.
function assemblySummary({ rootId, defaultId, builds }) {
  return {
    rootId,
    defaultId,
    builds: builds.map(({ id, name, number, itemId, rootId }) => ({
      id,
      name,
      number,
      itemId,
      rootId,
    })),
  };
}

// The part editor's engineering state excludes catalog-only items. Count
// the same items as the directory without transferring stock, detailed uses,
// revisions or configuration records a second time.
export async function libraryNavigation(db, ownerId) {
  const { items, projects, partsOnly, visibility } = await libraryDirectory(
    db,
    ownerId,
  );
  return {
    partsOnly,
    visibility,
    projects: projects.map(({ id, name, project_number }) => ({
      id,
      name,
      project_number,
    })),
    items: items.map((item) => ({
      partId: item.partId,
      productId: item.productId,
      part_number: item.part_number,
      mpn: item.mpn,
      name: item.name,
      kind: item.kind,
      is_tool: item.is_tool,
      archived: item.archived,
      is_assembly: asAssembly(item),
    })),
  };
}
