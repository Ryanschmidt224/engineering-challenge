// Keep each former project's saved build, files and history at its original
// URL. Snapshot its active part references once. Later collection edits and
// revisions of the live BOM are deliberately independent.
export async function initialCollections(db, account) {
  if (
    !db ||
    !(await db
      .prepare("SELECT 1 FROM sqlite_master WHERE name='engine_part_keys'")
      .first())
  )
    return [];
  const { results } = await db
    .prepare(
      `
    WITH RECURSIVE owned AS (
      SELECT p.id,p.name,n.project_number
      FROM engine_projects p JOIN engine_project_numbers n ON n.project_id=p.id
      WHERE p.owner_id=? AND p.restore_job_id IS NULL
      AND NOT EXISTS(SELECT 1 FROM engine_library_spaces s WHERE s.project_id=p.id)
      AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)
      AND NOT EXISTS(SELECT 1 FROM engine_project_archives a WHERE a.project_id=p.id AND a.archived_at IS NOT NULL)
    ), active(project_id,id,item_id) AS (
      SELECT o.project_id,o.id,o.item_id FROM engine_occurrences o JOIN owned p ON p.id=o.project_id WHERE o.parent_id IS NULL AND o.removed_at IS NULL
      UNION ALL
      SELECT o.project_id,o.id,o.item_id FROM engine_occurrences o JOIN active a ON a.id=o.parent_id AND a.project_id=o.project_id WHERE o.removed_at IS NULL
    )
    SELECT p.id,p.name,p.project_number,json_group_array(DISTINCT k.part_id) AS members
    FROM owned p LEFT JOIN active a ON p.id=a.project_id
    LEFT JOIN engine_part_keys k ON k.project_id=p.id AND k.item_id=a.item_id AND k.owner_id=?
    GROUP BY p.id ORDER BY p.name COLLATE NOCASE,p.project_number
  `,
    )
    .bind(account, account)
    .all();
  const seen = new Set();
  return results.map((row) => projectCollection(row, seen, true));
}

export function projectCollection(row, seen, includeWorkspace) {
  let name =
    row.name
      .trim()
      .replace(/[\u0000-\u001f]+/g, " ")
      .slice(0, 72) || "P" + row.project_number;
  const suffix = " · P" + row.project_number;
  if (seen.has(name.toLowerCase()))
    name = name.slice(0, 72 - suffix.length) + suffix;
  let suffixId = 0;
  while (seen.has(name.toLowerCase()))
    name = name.slice(0, 52) + " · " + seen.size + "-" + ++suffixId;
  seen.add(name.toLowerCase());
  return {
    id: "legacy-" + row.id,
    name,
    description:
      "From P" +
      row.project_number +
      ". Open the workspace for its original build and history.",
    partIds: [
      ...(includeWorkspace ? ["workspace:" + row.id] : []),
      ...JSON.parse(row.members).filter(Boolean),
    ],
  };
}

// An unnumbered catalog product can receive a company part ID on first use.
// Never guess when two independent drawings reference the same product.
// Project pins resolve to the same canonical part ID through engine_part_keys.
export async function reconcileCatalog(db, account, data) {
  return reconcileCatalogReferences(db, account, [
    data.pinned,
    data.commonStock,
    ...data.collections.map((group) => group.partIds),
  ]);
}

export async function reconcileCatalogReferences(db, account, lists) {
  const products = [
    ...new Set(
      lists
        .flat()
        .filter((k) => k.startsWith("catalog:"))
        .map((k) => k.slice(8)),
    ),
  ];
  if (!products.length || !db) return false;
  const { results } = await db
    .prepare(
      `
    SELECT s.product_id AS product,min(k.part_id) AS partId
    FROM engine_selections s JOIN engine_part_keys k ON k.project_id=s.project_id AND k.item_id=s.id AND k.owner_id=?
    WHERE s.product_id IN (SELECT value FROM json_each(?))
      AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=s.project_id)
    GROUP BY s.product_id HAVING count(DISTINCT k.part_id)=1
  `,
    )
    .bind(account, JSON.stringify(products))
    .all();
  if (!results.length) return false;
  const keys = new Map(results.map((r) => ["catalog:" + r.product, r.partId]));
  for (const list of lists) {
    const unique = new Set(list.map((k) => keys.get(k) || k));
    list.length = 0;
    for (const k of unique) list.push(k);
  }
  return true;
}
