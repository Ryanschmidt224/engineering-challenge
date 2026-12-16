import { storageJSONColumns } from "./project-storage-references.js";
// Fail closed for saved, legacy or staged JSON that cannot be inspected.
export function projectReferenceConditions(
  projectId,
  target,
  { ignoreRecord = null } = {},
) {
  const conditions = [
    {
      sql: "NOT EXISTS(SELECT 1 FROM engine_restore_rows s JOIN engine_restore_jobs j ON j.id=s.job_id WHERE j.project_id=? AND (NOT json_valid(s.data) OR instr(s.data,?)>0))",
      values: [projectId, target],
    },
  ];
  for (const [table, columns] of Object.entries(storageJSONColumns))
    for (const column of columns) {
      const except = table === "records" ? ignoreRecord : null;
      conditions.push({
        sql: `NOT EXISTS(SELECT 1 FROM engine_${table} t WHERE t.project_id=? ${except ? "AND t.id<>?" : ""} AND t.${column} IS NOT NULL AND (NOT json_valid(t.${column}) OR EXISTS(SELECT 1 FROM json_tree(CASE WHEN json_valid(t.${column}) THEN t.${column} ELSE 'null' END) j WHERE j.type='text' AND j.atom=?)))`,
        values: [projectId, ...(except ? [except] : []), target],
      });
    }
  return conditions;
}

// Whole instructions and last placements both remove a set of related rows.
// Restored copies can reuse row IDs. Only instruction deletion removes file
// bytes, so only it needs to inspect storage references across projects.
export function contentReferenceConditions(
  projectId,
  ids,
  targets,
  { projectOnly = false } = {},
) {
  const sets = Object.fromEntries(
    Object.entries(ids).map(([table, values]) => [
      table,
      JSON.stringify(values),
    ]),
  );
  const conditions = [
    {
      sql: "NOT EXISTS(SELECT 1 FROM engine_steps WHERE project_id=? AND id NOT IN(SELECT value FROM json_each(?)) AND (parent_id IN(SELECT value FROM json_each(?)) OR source_log_id IN(SELECT value FROM json_each(?))))",
      values: [projectId, sets.steps, sets.steps, sets.records],
    },
    {
      sql: "NOT EXISTS(SELECT 1 FROM engine_records WHERE project_id=? AND id NOT IN(SELECT value FROM json_each(?)) AND (step_id IN(SELECT value FROM json_each(?)) OR parent_record_id IN(SELECT value FROM json_each(?))))",
      values: [projectId, sets.records, sets.steps, sets.records],
    },
  ];
  const staged =
    "NOT json_valid(s.data) OR EXISTS(SELECT 1 FROM json_each(?) t WHERE instr(s.data,t.value)>0)";
  conditions.push(
    projectOnly
      ? {
          sql: `NOT EXISTS(SELECT 1 FROM engine_restore_rows s JOIN engine_restore_jobs j ON j.id=s.job_id WHERE j.project_id=? AND (${staged}))`,
          values: [projectId, targets],
        }
      : {
          sql: `NOT EXISTS(SELECT 1 FROM engine_restore_rows s WHERE ${staged})`,
          values: [targets],
        },
  );
  for (const [table, fields] of Object.entries({
    ...storageJSONColumns,
    steps: ["retired_path", "photo_ids"],
  })) {
    const filters = [],
      values = [];
    if (projectOnly) {
      filters.push("t.project_id=?");
      values.push(projectId);
    }
    if (sets[table]) {
      const selected = "t.id IN(SELECT value FROM json_each(?))";
      filters.push(
        projectOnly
          ? `NOT (${selected})`
          : `NOT (t.project_id=? AND ${selected})`,
      );
      if (!projectOnly) values.push(projectId);
      values.push(sets[table]);
    }
    const outside = filters.length ? filters.join(" AND ") + " AND " : "";
    for (const field of fields) {
      conditions.push({
        sql: `NOT EXISTS(SELECT 1 FROM engine_${table} t WHERE ${outside}t.${field} IS NOT NULL AND (NOT json_valid(t.${field}) OR EXISTS(SELECT 1 FROM json_tree(CASE WHEN json_valid(t.${field}) THEN t.${field} ELSE 'null' END) j WHERE j.type='text' AND j.atom IN(SELECT value FROM json_each(?)))))`,
        values: [...values, targets],
        table,
      });
    }
  }
  return conditions;
}
