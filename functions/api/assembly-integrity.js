// Structural edits come through the tree, item forms, bulk moves, archive
// and deletion. Check the same rules for all of them inside the project's
// optimistic revision boundary. A job may still record status or notes.
export async function checkAssemblyEdits(db, projectId, edits) {
  if (!edits.length) return;
  const { results } = await db
    .prepare(
      `
    WITH protected AS MATERIALIZED (
      SELECT id, json_extract(fields,'$.assemblyConfig.rootId') AS template,
        json_extract(fields,'$.assemblyBuild.occurrenceId') AS original
      FROM engine_items WHERE project_id=? AND is_assembly=1
        AND (json_type(fields,'$.assemblyBuild') IS NOT NULL
          OR json_type(fields,'$.assemblyConfig') IS NOT NULL)
    )
    SELECT o.id,o.item_id,o.parent_id,o.quantity,o.unit,p.template,p.original
    FROM engine_occurrences o LEFT JOIN protected p ON p.id=o.item_id
    WHERE o.project_id=? AND EXISTS(SELECT 1 FROM protected)
  `,
    )
    .bind(projectId, projectId)
    .all();
  if (!results.length) return;
  const rows = new Map(results.map((r) => [r.id, r]));
  const ownsBuild = (parent) => {
    for (let r = rows.get(parent); r; r = rows.get(r.parent_id))
      if (r.original) return true;
    return false;
  };
  const protectedItems = new Set(
    results.filter((r) => r.template || r.original).map((r) => r.item_id),
  );
  for (const edit of edits) {
    if (edit.renumber) {
      if (protectedItems.has(edit.renumber))
        throw Error("Keep the number assigned to each configurable assembly.");
      continue;
    }
    const old = rows.get(edit.id);
    const parent =
      edit.parent_id === undefined ? old?.parent_id : edit.parent_id;
    const moved = old && parent !== old.parent_id;
    if (
      old &&
      (old.original === old.id || old.template === old.id) &&
      (moved || edit.deleted)
    )
      throw Error(
        "Keep the original configuration in Parts. Add a separate occurrence to the parent.",
      );
    if (
      !edit.deleted &&
      !edit.removed &&
      old &&
      !moved &&
      (edit.quantity === undefined || edit.quantity === old.quantity) &&
      (edit.unit === undefined || edit.unit === old.unit)
    )
      continue;
    if (ownsBuild(parent) || ownsBuild(old?.parent_id))
      throw Error(
        "Components inside a numbered build are fixed. Copy its configuration to change them.",
      );
    const prior = rows.get(old?.parent_id);
    if (
      prior &&
      prior.template === prior.id &&
      (moved || edit.removed || edit.deleted)
    )
      throw Error(
        "This component belongs to a configuration template. Keep its original placement.",
      );
  }
}
