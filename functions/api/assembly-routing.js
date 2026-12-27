import { normalizeManufacturing } from "../../assets/manufacturing/model.js";
import { CommandConflict } from "./project-command.js";
import { rows } from "./project-state.js";

// The master contains alternative operations. A numbered assembly starts
// with one concrete setup in shop order, even if selections arrived out of
// order. After creation, changes belong to that assembly's own draft.
export function buildRouting(plan, operationIds) {
  const named = (plan?.operations ?? []).filter((op) => op.title);
  const ids = operationIds ?? named.map((op) => op.id);
  if (!Array.isArray(ids)) throw Error("Choose manufacturing operations.");
  const selected = named.filter((op) => ids.includes(op.id));
  if (selected.length !== ids.length)
    throw new CommandConflict(
      "The manufacturing setup changed. Review the selected operations.",
    );
  if (!selected.length) return;
  const operations = structuredClone(selected);
  for (const op of operations) {
    // Keep the instruction and drawing references, but a sign-off on the
    // master cannot certify a different part number or its drawing set.
    delete op.progress;
    delete op.specs?.verified;
    delete op.specs?.verify;
  }
  return normalizeManufacturing({
    ...plan,
    operations,
    quantity: null,
    builds: [],
    previousRun: undefined,
    workOrders: true,
  });
}

// PDF specifications must reference an active drawing on the new assembly.
// Reference the immutable file in the same workspace. Avoid both a second
// upload and copying drawings for options omitted from this configuration.
export async function routingAttachments(
  db,
  projectId,
  masterId,
  buildItemId,
  plan,
) {
  const selected = new Set();
  for (const { specs } of plan?.operations || []) {
    if (specs?.drawingId) selected.add(specs.drawingId);
    for (const field of specs?.fields || [])
      if (field.type === "document" && field.value) selected.add(field.value);
  }
  if (!selected.size) return () => {};
  const drawings = await rows(
    db,
    `SELECT m.file_id,m.caption,m.sort_order FROM engine_media m
       JOIN engine_files f ON f.project_id=m.project_id AND f.id=m.file_id
      WHERE m.project_id=? AND m.item_id=? AND m.active=1 AND m.role='drawing'
        AND f.state='ready' AND m.file_id IN (SELECT value FROM json_each(?))
      ORDER BY m.sort_order,m.id`,
    projectId,
    masterId,
    JSON.stringify([...selected]),
  );
  if (drawings.length !== selected.size)
    throw new CommandConflict(
      "Choose active drawings for the selected operations before assigning a number.",
    );
  return (w) => {
    for (const drawing of drawings)
      w.insert("engine_media", {
        ...drawing,
        id: crypto.randomUUID(),
        project_id: projectId,
        item_id: buildItemId,
        role: "drawing",
        active: 1,
        created_at: w.createdAt,
      });
  };
}

// Before a first release, even an earlier pin can reference today's master.
// It has no independent stock identity. Never build all alternatives together.
export function requireConcreteAssembly(item, master = false) {
  if (master || item?.fields?.assemblyConfig)
    throw new CommandConflict(
      "Choose a numbered configuration for " +
        (item?.part_number || "this assembly") +
        " in Parts. The master lists alternatives.",
    );
}
