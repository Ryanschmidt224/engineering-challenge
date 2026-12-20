import { schema } from "./company-schema.js";

// The company ID is the public identity. Storage coordinates remain private
// references to existing design data, files and immutable engineering history.
// Never infer identity from the display number or from a local UUID alone.
export const companyPartsSchema = [
  ...schema,
  `CREATE TABLE engine_project_archives (
    project_id TEXT PRIMARY KEY NOT NULL REFERENCES engine_projects(id) ON DELETE CASCADE,
    archived_at TEXT
  )`,
  `CREATE TABLE engine_company_parts (
    part_id TEXT PRIMARY KEY NOT NULL CHECK(length(part_id)=32 AND part_id NOT GLOB '*[^0-9a-f]*'),
    storage_id TEXT NOT NULL, item_id TEXT NOT NULL,
    UNIQUE(storage_id,item_id),
    FOREIGN KEY(storage_id,item_id) REFERENCES engine_items(project_id,id) ON DELETE CASCADE
  )`,
  `INSERT INTO engine_company_parts(part_id,storage_id,item_id)
   SELECT coalesce(r.record_id,lower(hex(randomblob(16)))),i.project_id,i.id
   FROM engine_items i JOIN engine_projects p ON p.id=i.project_id
   LEFT JOIN company_workspaces w ON w.administrator_id=p.owner_id
   LEFT JOIN company_records r ON r.workspace_id=w.id
     AND r.source_key=json_array('part',i.project_id,i.id,'')
   WHERE NOT EXISTS (SELECT 1 FROM engine_item_links l
     WHERE l.project_id=i.project_id AND l.item_id=i.id)`,
  // Restoring a detached copy always creates new IDs. The staged rows are
  // inaccessible until the project's atomic restore admission succeeds.
  `CREATE TRIGGER engine_part_register AFTER INSERT ON engine_items BEGIN
     INSERT INTO engine_company_parts(part_id,storage_id,item_id)
       VALUES(lower(hex(randomblob(16))),NEW.project_id,NEW.id);
   END`,
  // Project pins are snapshots. The same command creates a local snapshot
  // and binds it to the original. Never issue a second public identity.
  `CREATE TRIGGER engine_part_bind AFTER INSERT ON engine_item_links BEGIN
     DELETE FROM engine_company_parts WHERE storage_id=NEW.project_id AND item_id=NEW.item_id;
   END`,
  `CREATE VIEW engine_part_keys AS
     SELECT i.project_id,i.id AS item_id,c.part_id,p.owner_id,
       c.storage_id AS source_project_id,c.item_id AS source_item_id
     FROM engine_items i JOIN engine_projects p ON p.id=i.project_id
     LEFT JOIN engine_item_links l ON l.project_id=i.project_id AND l.item_id=i.id
     JOIN engine_company_parts c ON c.storage_id=coalesce(l.source_project_id,i.project_id)
       AND c.item_id=coalesce(l.source_item_id,i.id)
     JOIN engine_projects s ON s.id=c.storage_id AND s.owner_id=p.owner_id
     WHERE p.restore_job_id IS NULL AND s.restore_job_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)
       AND NOT EXISTS (SELECT 1 FROM engine_project_deletions d WHERE d.project_id=s.id)`,
  // A removed source placement is never used as a live project build.
  // Other projects can keep using the design when every origin row is closed.
  `CREATE VIEW engine_detached_parts AS
     SELECT c.storage_id AS project_id,c.item_id,c.part_id,p.owner_id
     FROM engine_company_parts c JOIN engine_projects p ON p.id=c.storage_id
     WHERE p.restore_job_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)
       AND NOT EXISTS (SELECT 1 FROM engine_occurrences o WHERE o.project_id=c.storage_id
         AND o.item_id=c.item_id AND o.removed_at IS NULL)
       AND EXISTS (SELECT 1 FROM engine_item_links l JOIN engine_projects b ON b.id=l.project_id
          WHERE l.source_project_id=c.storage_id AND l.source_item_id=c.item_id
            AND b.owner_id=p.owner_id AND b.restore_job_id IS NULL
            AND NOT EXISTS(SELECT 1 FROM engine_project_deletions j WHERE j.project_id=b.id))`,
];
