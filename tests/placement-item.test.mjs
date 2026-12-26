import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers/project-workspace.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { createStandalone } from "../functions/api/item-library.js";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { itemDetails } from "../functions/api/project-state.js";

async function partFixture(t) {
  const f = await fixture();
  t.after(() => f.db.close());
  const part = await createStandalone(
    f.db,
    f.owner.id,
    {
      expectedRevision: null,
      operationId: crypto.randomUUID(),
      details: {
        name: "Outside spacer",
        short_name: "Spacer",
        fields: {
          supply: "purchased",
          purchase_type: "made_to_order",
          vendor: "Example shop",
          supplier_number: "SHOP-42",
          mpn: "V-100",
        },
      },
    },
    f.env,
  );
  const origin = "https://preview.example.test";
  const request = async (path, body, owner = f.owner) => {
    const response = await handleProjectWorkspace(
      new Request(
        origin + "/api/project-engine/projects/" + part.projectId + path,
        {
          ...(body && {
            method: "PATCH",
            headers: { origin, "content-type": "application/json" },
            body: JSON.stringify({ ...body, operationId: crypto.randomUUID() }),
          }),
        },
      ),
      f.env,
      owner,
    );
    return { status: response.status, result: await response.json() };
  };
  const preview = (owner) =>
    request("/state?placementItem=" + part.itemId, null, owner);
  return { f, part, request, preview };
}

test("place an outside part under a chosen number without changing supplier numbers or creating another original", async (t) => {
  const { f, part, request, preview } = await partFixture(t);
  assert.equal((await preview({ id: "someone-else" })).status, 404);
  const before = ok(await preview());
  assert.equal(before.editable, true);
  assert.equal(before.items.length, 1);
  const details = itemDetails(before.items[0]);
  assert.equal(details.fields.supplier_number, "SHOP-42");
  details.part_number = "CUSTOM-512";
  const saved = ok(
    await request("/items/" + part.itemId, {
      occurrenceId: part.occurrenceId,
      expectedRevision: before.project.revision,
      details,
    }),
  );
  const target = await destination(f);
  const place = {
    sourceProjectId: part.projectId,
    sourceItemId: part.itemId,
    sourceOccurrenceId: part.occurrenceId,
    placementSourceRevision: before.project.revision,
    build: { quantity: 4, unit: "pcs" },
  };
  assert.equal((await target.use(place)).status, 409);
  assert.equal((await target.state()).items.length, 0);
  place.placementSourceRevision = saved.revision;
  const options = {
    operationId: crypto.randomUUID(),
    revision: target.revision(),
  };
  const first = ok(await target.use(place, options));
  assert.deepEqual(ok(await target.use(place, options)), first);
  const state = await target.state();
  assert.equal(state.items.length, 1);
  assert.equal(state.items[0].part_number, "CUSTOM-512");
  assert.equal(state.items[0].fields.mpn, "V-100");
  assert.equal(state.items[0].fields.supplier_number, "SHOP-42");
  assert.equal(state.libraryLinks[0].source_item_id, part.itemId);
  assert.equal(state.occurrences[0].quantity, 4);
  assert.equal(ok(await preview()).editable, false);
  assert.equal(
    (await target.call("/state?placementItem=" + first.itemId)).status,
    404,
  );
});

test("shared and released definitions stay read-only during Add to project", async (t) => {
  const { f, part, preview } = await partFixture(t);
  f.db.sqlite
    .prepare(
      "INSERT INTO engine_events (id,project_id,item_id,type,title,payload,created_at) VALUES(?,?,?,?,?,?,?)",
    )
    .run(
      crypto.randomUUID(),
      part.projectId,
      part.itemId,
      "part_release_imported",
      "Imported",
      JSON.stringify({ level: 1 }),
      new Date().toISOString(),
    );
  assert.equal(ok(await preview()).editable, false);
});
