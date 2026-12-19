// Existing project definitions become library entries in place. No mass copy,
// re-keying, or name-based merge. Only additional uses need mapping rows.
export const librarySchema = [
  `CREATE TABLE engine_library_spaces(
    project_id TEXT PRIMARY KEY NOT NULL REFERENCES engine_projects(id),
    owner_id TEXT NOT NULL UNIQUE)`,
  `CREATE TABLE engine_item_links(
    project_id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    source_project_id TEXT NOT NULL,
    source_item_id TEXT NOT NULL,
    source_revision INTEGER NOT NULL CHECK(source_revision>=1),
    PRIMARY KEY(project_id,item_id),
    UNIQUE(project_id,source_project_id,source_item_id),
    CHECK(project_id<>source_project_id),
    FOREIGN KEY(project_id,item_id) REFERENCES engine_items(project_id,id) ON DELETE CASCADE,
    FOREIGN KEY(source_project_id,source_item_id) REFERENCES engine_items(project_id,id) ON DELETE RESTRICT)`,
  `CREATE INDEX engine_item_uses ON engine_item_links(source_project_id,source_item_id)`,
  `CREATE TRIGGER engine_library_owner BEFORE INSERT ON engine_library_spaces
    WHEN NOT EXISTS(SELECT 1 FROM engine_projects WHERE id=NEW.project_id AND owner_id=NEW.owner_id)
    BEGIN SELECT RAISE(ABORT,'LIBRARY_OWNER_MISMATCH'); END`,
  `CREATE TRIGGER engine_link_identity BEFORE INSERT ON engine_item_links
    WHEN NOT EXISTS(
      SELECT 1 FROM engine_projects a JOIN engine_projects b ON b.owner_id=a.owner_id
      JOIN engine_items i ON i.project_id=a.id AND i.id=NEW.item_id
      JOIN engine_items s ON s.project_id=b.id AND s.id=NEW.source_item_id
      WHERE a.id=NEW.project_id AND b.id=NEW.source_project_id
      AND i.part_number=s.part_number AND s.revision_level=NEW.source_revision
      AND NOT EXISTS(SELECT 1 FROM engine_item_links WHERE project_id=b.id AND item_id=s.id)
      AND NOT EXISTS(SELECT 1 FROM engine_item_links WHERE source_project_id=a.id AND source_item_id=i.id)
      AND NOT EXISTS(SELECT 1 FROM engine_library_spaces WHERE project_id=a.id))
    BEGIN SELECT RAISE(ABORT,'INVALID_LIBRARY_SOURCE'); END`,
  `CREATE TRIGGER engine_link_immutable BEFORE UPDATE ON engine_item_links
    BEGIN SELECT RAISE(ABORT,'IMMUTABLE_LIBRARY_LINK'); END`,
  `CREATE TRIGGER engine_shared_number BEFORE UPDATE OF part_number ON engine_items
    WHEN NEW.part_number<>OLD.part_number AND
    (EXISTS(SELECT 1 FROM engine_item_links WHERE project_id=OLD.project_id AND item_id=OLD.id)
     OR EXISTS(SELECT 1 FROM engine_item_links WHERE source_project_id=OLD.project_id AND source_item_id=OLD.id))
    BEGIN SELECT RAISE(ABORT,'SHARED_PART_NUMBER'); END`,
];
