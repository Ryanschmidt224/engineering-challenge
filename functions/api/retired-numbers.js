import { projectNumberKey } from "../../assets/project-item-model.js";
import { referenced } from "./development-history.js";

// Development displays a suffix and may add separators. A change of spelling
// must never be sufficient to reclaim a retired number.
export const retirementKey = (value) =>
  projectNumberKey(
    value
      .trim()
      .toUpperCase()
      .replace(/-DEV$/, "")
      .replace(/^([A-Z]{1,10})\s*-\s*(\d+)$/, "$1$2"),
  );
export function draftDefinitions(w) {
  const released = new Set(
    w.releases.flatMap((r) => r.parts.map((p) => p.number)),
  );
  const parts = new Map();
  for (const p of referenced(w)) {
    const number = p.details?.part_number;
    if (!p.ref && number && !released.has(number) && !parts.has(number))
      parts.set(number, {
        number,
        name: p.name,
        assembly: !!p.details.is_assembly,
      });
  }
  for (const number of w.held || [])
    if (!released.has(number) && !parts.has(number))
      parts.set(number, { number, name: "Earlier revision" });
  return [...parts.values()];
}

// Capture former numbers before configurations disappear. Only the last
// placement of an original owns its numbers. Linked copies never retire them.
export async function originalNumbers(db, project, row) {
  const rows = await db
    .prepare(
      `SELECT part_number FROM engine_items WHERE project_id=?1 AND id=?2
    UNION SELECT json_extract(snapshot,'$.item.part_number') FROM engine_configurations
    WHERE project_id=?1 AND item_id=?2 AND json_type(snapshot,'$.item.part_number')='text'`,
    )
    .bind(project.id, row.item_id)
    .all();
  const seen = new Set();
  return rows.results.flatMap(({ part_number: number }) => {
    const key = retirementKey(number);
    if (seen.has(key)) return [];
    seen.add(key);
    return [
      {
        number,
        name: row.name,
        source: project.name,
        assembly: !!row.is_assembly,
        by: project.owner_id,
        date: new Date().toISOString(),
      },
    ];
  });
}
