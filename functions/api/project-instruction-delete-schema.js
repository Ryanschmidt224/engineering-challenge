import { storageJSONColumns } from "./project-storage-references.js";
const columns = { ...storageJSONColumns, steps: ["retired_path", "photo_ids"] };
const retired = (expression) =>
  `EXISTS(SELECT 1 FROM engine_instruction_deletions d,json_each(d.files) f,json_tree(CASE WHEN json_valid(${expression}) THEN ${expression} ELSE 'null' END) j WHERE NEW.project_id=d.project_id AND j.type='text' AND (j.atom=json_extract(f.value,'$.id') OR j.atom=json_extract(f.value,'$.key')))`;
// One journal retains exact, owner-admitted keys for retry and fences adoption.
// It contains no instruction text and survives removal of project content.
export const instructionDeleteSchema = [
  `CREATE TABLE engine_instruction_deletions(project_id TEXT NOT NULL,operation_id TEXT NOT NULL,actor_id TEXT NOT NULL,step_id TEXT NOT NULL,files TEXT NOT NULL CHECK(json_valid(files) AND json_type(files)='array'),created_at TEXT NOT NULL,completed_at TEXT,last_swept_at TEXT,PRIMARY KEY(project_id,operation_id),UNIQUE(project_id,step_id))`,
  `CREATE TRIGGER engine_instruction_delete_journal_delete BEFORE DELETE ON engine_instruction_deletions BEGIN SELECT RAISE(ABORT,'INSTRUCTION_DELETE_FENCE_PERMANENT'); END`,
  `CREATE TRIGGER engine_instruction_delete_journal_identity BEFORE UPDATE OF project_id,operation_id,actor_id,step_id,files,created_at ON engine_instruction_deletions BEGIN SELECT RAISE(ABORT,'INSTRUCTION_DELETE_FENCE_PERMANENT'); END`,
  ...["INSERT", "UPDATE"].map(
    (action) =>
      `CREATE TRIGGER engine_instruction_file_fence_${action.toLowerCase()} BEFORE ${action} ON engine_files WHEN EXISTS(SELECT 1 FROM engine_instruction_deletions d,json_each(d.files) f WHERE NEW.r2_key=json_extract(f.value,'$.key') OR (NEW.project_id=d.project_id AND NEW.id=json_extract(f.value,'$.id'))) BEGIN SELECT RAISE(ABORT,'INSTRUCTION_FILE_DELETED'); END`,
  ),
  ...Object.entries(columns).flatMap(([table, fields]) =>
    ["INSERT", "UPDATE OF " + fields.join(",")].map(
      (action, i) =>
        `CREATE TRIGGER engine_instruction_reference_fence_${table}_${i} BEFORE ${action} ON engine_${table} WHEN ${fields.map((field) => retired("NEW." + field)).join(" OR ")} BEGIN SELECT RAISE(ABORT,'INSTRUCTION_FILE_DELETED'); END`,
    ),
  ),
  ...["INSERT", "UPDATE OF data"].map(
    (action, i) =>
      `CREATE TRIGGER engine_instruction_stage_fence_${i} BEFORE ${action} ON engine_restore_rows WHEN EXISTS(SELECT 1 FROM engine_instruction_deletions d,json_each(d.files) f WHERE EXISTS(SELECT 1 FROM engine_restore_jobs j WHERE j.id=NEW.job_id AND j.project_id=d.project_id) AND (instr(NEW.data,json_extract(f.value,'$.key'))>0 OR instr(NEW.data,json_extract(f.value,'$.id'))>0)) BEGIN SELECT RAISE(ABORT,'INSTRUCTION_FILE_DELETED'); END`,
  ),
];
