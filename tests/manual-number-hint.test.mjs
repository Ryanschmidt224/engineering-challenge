import { test } from "node:test";
import assert from "node:assert/strict";
import { counts, fixture } from "./helpers/project-workspace.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { engineOrigin } from "./helpers/project-engine.mjs";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { itemDetails } from "../functions/api/project-state.js";

async function hints(f, owner = f.owner) {
  const result = await handleProjectWorkspace(
    new Request(engineOrigin + "/api/project-engine/library?numberHints=1"),
    f.env,
    owner,
  );
  const body = await result.json();
  assert.equal(result.status, 200, JSON.stringify(body));
  assert.deepEqual(Object.keys(body), ["hints"]);
  for (const entry of body.hints)
    assert.deepEqual(Object.keys(entry).sort(), ["number", "prefix"]);
  return Object.fromEntries(
    body.hints.map(({ prefix, number }) => [prefix, number]),
  );
}

test("Manual suggestions use the lowest free part slot and respect owner-wide historical numbers", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const other = await destination(f, f.owner, "HP");
  const part = ok(
    await other.call("/items", "POST", { details: { name: "Plate" } }),
  );
  const first = (await other.state()).items.find(
    (row) => row.id === part.itemId,
  );
  assert.equal(first.part_number, "HP100");
  ok(
    await other.call("/items/" + part.itemId, "PATCH", {
      details: { ...itemDetails(first), part_number: "hp000101" },
    }),
  );
  ok(await other.call("/items/" + part.itemId + "/archive", "POST"));
  ok(
    await f.call("/items", "POST", {
      assignNumber: false,
      details: { name: "Roller", part_number: "HP103" },
    }),
  );
  const before = await counts(f.db);
  assert.deepEqual(await hints(f), { HP: "HP102", NR: "NR101", IT: "IT1000" });
  assert.deepEqual(await hints(f, { id: "second-owner" }), { IT: "IT1000" });
  assert.deepEqual(await counts(f.db), before);
  // Reading a hint creates no reservation. A subsequent save can take it.
  ok(
    await f.call("/items", "POST", {
      assignNumber: false,
      details: { name: "Shim", part_number: "HP102" },
    }),
  );
  assert.equal((await hints(f)).HP, "HP104");
});

test("Manual prefixes retain configured ranges, old padding, general numbering and punctuation", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  for (const [prefix, format] of [
    ["AX", { automaticPrefix: false }],
    ["DB-", {}],
  ]) {
    const result = await handleProjectWorkspace(
      new Request(
        engineOrigin + "/api/project-engine/projects/" + crypto.randomUUID(),
        {
          method: "POST",
          headers: { origin: engineOrigin, "content-type": "application/json" },
          body: JSON.stringify({
            operationId: crypto.randomUUID(),
            expectedRevision: null,
            name: "Test " + prefix,
            prefix,
            digits: 4,
            ...format,
          }),
        },
      ),
      f.env,
      f.owner,
    );
    assert.equal(result.status, 200, await result.text());
  }
  for (const number of [
    "IT1000",
    "aX1000",
    "DB-0100",
    "SW-100",
    "SW-100-A",
    "HP001",
    "HP-100",
  ]) {
    ok(
      await f.call("/items", "POST", {
        assignNumber: false,
        details: { name: "Part " + number, part_number: number },
      }),
    );
  }
  const next = await hints(f);
  assert.equal(next.IT, "IT1001");
  assert.equal(next.AX, "AX1001");
  assert.equal(next["DB-"], "DB-0101");
  assert.equal(next["SW-"], "SW-101");
  assert.equal(next.HP, "HP100");
  assert.equal(next["HP-"], "HP-101");
});
