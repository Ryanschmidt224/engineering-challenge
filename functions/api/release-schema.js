// Allow an exact issued design as well as the current level of a part
// without releases. The existing identity, owner and one-hop checks remain.
export const releaseSchema = [
  `CREATE UNIQUE INDEX engine_release_levels ON engine_events(project_id,item_id,json_extract(payload,'$.level')) WHERE type='part_released'`,
  `CREATE UNIQUE INDEX engine_release_reviews ON engine_events(project_id,item_id,json_extract(payload,'$.releaseId'),json_extract(payload,'$.opId')) WHERE type='operation_approved'`,
  `CREATE INDEX engine_imported_releases ON engine_events(project_id,item_id) WHERE type='part_release_imported'`,
  `DROP TRIGGER engine_link_identity`,
  `CREATE TRIGGER engine_link_identity BEFORE INSERT ON engine_item_links
    WHEN NOT EXISTS(
      SELECT 1 FROM engine_projects a JOIN engine_projects b ON b.owner_id=a.owner_id
      JOIN engine_items i ON i.project_id=a.id AND i.id=NEW.item_id
      JOIN engine_items s ON s.project_id=b.id AND s.id=NEW.source_item_id
      WHERE a.id=NEW.project_id AND b.id=NEW.source_project_id
      AND i.part_number=s.part_number AND i.revision_level=NEW.source_revision
      AND ((s.revision_level=NEW.source_revision AND NOT EXISTS(
          SELECT 1 FROM engine_events e WHERE e.project_id=b.id AND e.item_id=s.id AND e.type='part_released'))
        OR EXISTS(SELECT 1 FROM engine_events e WHERE e.project_id=b.id AND e.item_id=s.id
          AND e.type='part_released' AND json_extract(e.payload,'$.level')=NEW.source_revision))
      AND NOT EXISTS(SELECT 1 FROM engine_events e WHERE e.project_id=a.id AND e.item_id=i.id AND e.type='part_released')
      AND NOT EXISTS(SELECT 1 FROM engine_item_links WHERE project_id=b.id AND item_id=s.id)
      AND NOT EXISTS(SELECT 1 FROM engine_item_links WHERE source_project_id=a.id AND source_item_id=i.id)
      AND NOT EXISTS(SELECT 1 FROM engine_library_spaces WHERE project_id=a.id))
    BEGIN SELECT RAISE(ABORT,'INVALID_LIBRARY_SOURCE'); END`,
];

// Parts now owns real assembly placements. Allow it to receive component
// pins with the same owner, immutable release and direct-source checks as
// every earlier workspace. No stored releases or existing links are updated.
export const componentLinkSchema = [
  `DROP TRIGGER engine_link_identity`,
  `CREATE TRIGGER engine_link_identity BEFORE INSERT ON engine_item_links
    WHEN NOT EXISTS(
      SELECT 1 FROM engine_projects a JOIN engine_projects b ON b.owner_id=a.owner_id
      JOIN engine_items i ON i.project_id=a.id AND i.id=NEW.item_id
      JOIN engine_items s ON s.project_id=b.id AND s.id=NEW.source_item_id
      WHERE a.id=NEW.project_id AND b.id=NEW.source_project_id
      AND i.part_number=s.part_number AND i.revision_level=NEW.source_revision
      AND ((s.revision_level=NEW.source_revision AND NOT EXISTS(
          SELECT 1 FROM engine_events e WHERE e.project_id=b.id AND e.item_id=s.id AND e.type='part_released'))
        OR EXISTS(SELECT 1 FROM engine_events e WHERE e.project_id=b.id AND e.item_id=s.id
          AND e.type='part_released' AND json_extract(e.payload,'$.level')=NEW.source_revision))
      AND NOT EXISTS(SELECT 1 FROM engine_events e WHERE e.project_id=a.id AND e.item_id=i.id AND e.type='part_released')
      AND NOT EXISTS(SELECT 1 FROM engine_item_links WHERE project_id=b.id AND item_id=s.id)
      AND NOT EXISTS(SELECT 1 FROM engine_item_links WHERE source_project_id=a.id AND source_item_id=i.id)
      )
    BEGIN SELECT RAISE(ABORT,'INVALID_LIBRARY_SOURCE'); END`,
];
