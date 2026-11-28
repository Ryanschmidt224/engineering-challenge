// Existing immutable design configurations also reserve former numbers.
// Keeping reservations with their evidence makes old project/site backups
// self-contained without a second mutable numbering ledger.
export const partNumberReservationsSQL = `SELECT id,part_number FROM engine_items WHERE project_id=?
 UNION SELECT item_id AS id,json_extract(snapshot,'$.item.part_number') AS part_number
 FROM engine_configurations WHERE project_id=? AND json_type(snapshot,'$.item.part_number')='text'`;
export const partNumberReservations = (db, projectId) =>
  db.prepare(partNumberReservationsSQL).bind(projectId, projectId);
