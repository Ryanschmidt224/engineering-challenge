// The owner switch is a separate, explicit decision. Opening an existing
// database installs the tables but never converts or renumbers its records.
export const partsOwnerSchema = [
  `CREATE TABLE engine_parts_owners(
    owner_id TEXT PRIMARY KEY NOT NULL,
    migrated_at TEXT NOT NULL,
    report TEXT NOT NULL CHECK(json_valid(report)))`,
  // The preparation token serializes final admission with recovery if a
  // request stops between the conditional R2 write and the D1 commit.
  `CREATE TABLE engine_parts_preparations(
    owner_id TEXT PRIMARY KEY NOT NULL, attempt TEXT NOT NULL)`,
  // A deletion started before the switch must finish first. Once live,
  // each original's storage belongs to Parts and is no longer a deletable build.
  `CREATE TRIGGER engine_parts_protect_storage BEFORE INSERT ON engine_project_deletions
   WHEN EXISTS(SELECT 1 FROM engine_parts_owners o JOIN engine_projects p ON o.owner_id=p.owner_id
     WHERE p.id=NEW.project_id)
   BEGIN SELECT RAISE(ABORT,'PARTS_STORAGE_IN_USE'); END`,
  `CREATE TRIGGER engine_parts_stop_restore BEFORE INSERT ON engine_restore_jobs
   WHEN EXISTS(SELECT 1 FROM engine_parts_owners o WHERE o.owner_id=NEW.actor_id)
   BEGIN SELECT RAISE(ABORT,'PARTS_STORAGE_IN_USE'); END`,
];
