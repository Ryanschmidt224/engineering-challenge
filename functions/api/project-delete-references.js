import { storageJSONColumns } from "./project-storage-references.js";
// Fail closed for saved, legacy or staged JSON that cannot be inspected.
export function projectReferenceConditions(
  projectId,
  target,
  {
    ignoreStep = null,
    ignoreRecord = null,
    ignoreItemConfigurations = null,
  } = {},
) {
  const conditions = [
    {
      sql: "NOT EXISTS(SELECT 1 FROM engine_restore_rows s JOIN engine_restore_jobs j ON j.id=s.job_id WHERE j.project_id=? AND (NOT json_valid(s.data) OR instr(s.data,?)>0))",
      values: [projectId, target],
    },
  ];
  for (const [table, columns] of Object.entries(storageJSONColumns))
    for (const column of columns) {
      const except =
        table === "steps"
          ? ignoreStep
          : table === "records"
            ? ignoreRecord
            : table === "configurations"
              ? ignoreItemConfigurations
              : null;
      const field = table === "configurations" ? "item_id" : "id";
      conditions.push({
        sql: `NOT EXISTS(SELECT 1 FROM engine_${table} t WHERE t.project_id=? ${except ? `AND t.${field}<>?` : ""} AND t.${column} IS NOT NULL AND (NOT json_valid(t.${column}) OR EXISTS(SELECT 1 FROM json_tree(CASE WHEN json_valid(t.${column}) THEN t.${column} ELSE 'null' END) j WHERE j.type='text' AND j.atom=?)))`,
        values: [projectId, ...(except ? [except] : []), target],
      });
    }
  return conditions;
}
