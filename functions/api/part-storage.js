// Old storage IDs still address files, issued revisions and order snapshots.
// After the owner moves to Parts, they are only addresses. They no longer
// identify a parent assembly, a source of demand, or a project assignment.
// These expressions take SQL column references only, never request values.
export const partsOnlySQL = (owner = "p.owner_id") =>
  `EXISTS(SELECT 1 FROM engine_parts_owners po WHERE po.owner_id=${owner})`;
export const partStoreSQL = (project = "p.id", owner = "p.owner_id") =>
  `(${partsOnlySQL(owner)} OR EXISTS(SELECT 1 FROM engine_library_spaces ls WHERE ls.project_id=${project}))`;
