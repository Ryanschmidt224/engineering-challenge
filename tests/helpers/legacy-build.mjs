import assert from "node:assert/strict";
import { normalizeManufacturing } from "../../assets/manufacturing/model.js";

// Install a pre-work-order record only in a fresh, in-memory fixture.
// Edits, task progression and migration still go through the real Worker.
export function seedLegacyBuild({ db, projectId, itemId }, plan) {
  const saved = normalizeManufacturing(plan);
  assert.ok(!saved.workOrders);
  const result = db.sqlite
    .prepare(
      `UPDATE engine_items SET fields=json_set(fields,'$.manufacturing',json(?))
       WHERE project_id=? AND id=? AND json_type(fields,'$.manufacturing') IS NULL`,
    )
    .run(JSON.stringify(saved), projectId, itemId);
  assert.equal(result.changes, 1, "Expected a part without a setup");
}

export async function seedBrowserBuild(
  api,
  origin,
  projectId,
  itemId,
  operations,
  quantity = null,
) {
  const response = await api.post("/__test__/legacy-build", {
    headers: { origin },
    data: { projectId, itemId, plan: { operations, builds: [], quantity } },
  });
  assert.ok(response.ok(), await response.text());
}
