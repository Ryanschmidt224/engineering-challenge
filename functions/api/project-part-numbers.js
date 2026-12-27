import { partStoreSQL } from "./part-storage.js";
import {
  allocatePartNumber,
  projectNumberKey,
} from "../../assets/project-item-model.js";
import { itemNameKey } from "../../assets/project-identity.js";
import { CommandConflict } from "./project-command.js";

// Before copying a definition into a project, check that project's own rows,
// including links. A copied project can legitimately reuse an old item UUID.
const localReservationsSQL = `SELECT id,part_number FROM engine_items WHERE project_id=?
 UNION SELECT item_id AS id,json_extract(snapshot,'$.item.part_number') AS part_number
 FROM engine_configurations WHERE project_id=? AND json_type(snapshot,'$.item.part_number')='text'`;
export const localPartNumberReservations = (db, projectId) =>
  db.prepare(localReservationsSQL).bind(projectId, projectId);

const visibleProject = `p.restore_job_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)`;

// Former numbers belong to their original definition, even when archived.
// Linked copies share their source's reservation and never claim a second one.
// Collect these once and look up configurations by (project_id,item_id) to
// avoid a scan of every owner's snapshots on each project load.
const reservationsSQL = (owner) => `WITH originals AS MATERIALIZED (
 SELECT i.project_id,i.id,i.name,i.part_number AS current_number,
        p.name AS project_name,n.project_number,
        ${partStoreSQL()} AS library_space,
        EXISTS(SELECT 1 FROM engine_occurrences o WHERE o.project_id=i.project_id
               AND o.item_id=i.id AND o.removed_at IS NULL) AS active
 FROM engine_projects p
 JOIN engine_project_numbers n ON n.project_id=p.id
 JOIN engine_items i ON i.project_id=p.id
 WHERE p.owner_id=${owner} AND ${visibleProject}
   AND NOT EXISTS(SELECT 1 FROM engine_item_links l WHERE l.project_id=i.project_id AND l.item_id=i.id)
), numbers AS (
 SELECT project_id,id,current_number AS part_number FROM originals
 UNION
 SELECT c.project_id,c.item_id,json_extract(c.snapshot,'$.item.part_number')
 FROM originals i CROSS JOIN engine_configurations c ON c.project_id=i.project_id AND c.item_id=i.id
 WHERE json_type(c.snapshot,'$.item.part_number')='text'
)
SELECT i.*,r.part_number FROM originals i JOIN numbers r USING(project_id,id)
ORDER BY i.project_id,i.id,r.part_number`;

export const partNumberReservationsSQL = reservationsSQL(
  "(SELECT owner_id FROM engine_projects WHERE id=?)",
);
export const partNumberReservations = (db, projectId) =>
  db.prepare(partNumberReservationsSQL).bind(projectId);
export const ownerPartNumberReservations = (db, ownerId) =>
  db.prepare(reservationsSQL("?")).bind(ownerId);

// New item reads this once, on demand. Only return the next number for
// each series. Archived definitions and old revisions still reserve numbers
// even though they may be absent from the visible Parts directory.
export async function numberHints(db, ownerId) {
  const [numbers, formats] = await db.batch([
    db
      .prepare(
        "SELECT DISTINCT part_number FROM (" + reservationsSQL("?") + ")",
      )
      .bind(ownerId),
    db
      .prepare(
        `SELECT p.prefix,p.digits,
      json_extract(p.overview,'$.extendedNumbering') AS extended
      FROM engine_projects p WHERE p.owner_id=? AND ${visibleProject}
      ORDER BY NOT EXISTS(SELECT 1 FROM engine_project_archives a WHERE a.project_id=p.id), p.created_at, p.id`,
      )
      .bind(ownerId),
  ]);
  const series = new Map();
  const reserved = new Map();
  const stem = (value) => value.replace(/\d+$/, "");
  for (const row of numbers.results) {
    const number = row.part_number.trim().toUpperCase();
    const prefix = stem(number);
    if (!prefix || prefix.length > 10 || prefix === number) continue;
    if (!reserved.has(prefix)) {
      reserved.set(prefix, []);
      series.set(prefix, { prefix, digits: 3 });
    }
    reserved.get(prefix).push(number);
  }
  // Explicit settings override the default, including legacy four-digit
  // padding. General numbering uses IT1000 even before the first IT item.
  for (const { prefix: raw, digits, extended } of formats.results) {
    const prefix = raw.trim().toUpperCase();
    if (prefix && prefix.length <= 10)
      series.set(prefix, { prefix, digits, extended: extended === 1 });
  }
  series.set("IT", { prefix: "IT", digits: 4, extended: true });
  const hints = [];
  for (const format of series.values()) {
    const { prefix } = format;
    const number = allocatePartNumber(format, reserved.get(stem(prefix)) || []);
    hints.push({ prefix, number });
  }
  return { hints };
}

// Read the owner revision set and reservations in one D1 transaction. Compare
// that same set at admission, before the receipt or any writes. A check of the
// destination project alone misses concurrent allocations in other projects.
// A single bound value also works for owners with more than 100 projects.
const revisionsSQL = `SELECT json_group_object(id,revision) AS versions FROM (
 SELECT p.id,p.revision FROM engine_projects p
 WHERE p.owner_id=? AND ${visibleProject} ORDER BY p.id
)`;

export async function numberPlan(db, project) {
  const [reservations, versions] = await db.batch([
    ownerPartNumberReservations(db, project.owner_id),
    db.prepare(revisionsSQL).bind(project.owner_id),
  ]);
  const existing = reservations.results;
  return {
    existing,
    checkNumber(number, itemId = null) {
      const key = projectNumberKey(number);
      if (
        existing.some(
          (row) =>
            (row.project_id !== project.id || row.id !== itemId) &&
            projectNumberKey(row.part_number.trim()) === key,
        )
      )
        throw new CommandConflict(
          "That part number belongs to another part. Archived parts and former numbers stay reserved across all your projects. Choose another number or reuse the existing part.",
        );
    },
    checkName(name) {
      const key = itemNameKey(name);
      if (
        existing.some(
          (row) =>
            row.active &&
            row.current_number === row.part_number &&
            itemNameKey(row.name) === key,
        )
      )
        throw new CommandConflict(
          "A part with that specific name already exists. Reload and choose whether to reuse it or create a new part.",
        );
    },
    guard(writer) {
      writer.require(
        `(${revisionsSQL})=?`,
        project.owner_id,
        versions.results[0].versions,
      );
    },
  };
}
