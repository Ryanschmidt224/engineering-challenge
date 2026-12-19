import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture, counts } from "./helpers/project-workspace.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { itemDetails } from "../functions/api/project-state.js";

const anotherProject = (f, owner) => destination(f, owner, "NR");
const state = async (project) => ok(await project.call("/state"));
const manual = (name, part_number) => ({
  assignNumber: false,
  details: { name, part_number },
});

test("owner-wide reservations include archived and historical numbers without leaking across owners", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const other = await anotherProject(f);
  const original = itemDetails((await state(f)).items[0]);
  ok(
    await f.call("/items/" + f.itemId, "PATCH", {
      details: { ...original, part_number: "Ab-0007" },
    }),
  );
  ok(await f.call("/items/" + f.itemId + "/archive", "POST"));
  ok(
    await f.call("/items", "POST", {
      details: { name: "Frame", is_assembly: true },
    }),
  );
  for (const number of ["nr000100", "Ab-7", "aB-07", "nr1"]) {
    assert.equal(
      (await other.call("/items", "POST", manual("Rejected", number))).status,
      409,
    );
  }
  const part = ok(
    await other.call("/items", "POST", { details: { name: "Washer" } }),
  );
  ok(
    await other.call("/items", "POST", {
      details: { name: "Sub", is_assembly: true },
    }),
  );
  const saved = await state(other);
  assert.deepEqual(saved.items.map((row) => row.part_number).sort(), [
    "NR002",
    "NR101",
  ]);
  const historical = saved.part_numbers.find(
    (row) => row.part_number === "NR100",
  );
  assert.equal(historical.project_id, f.projectId);
  assert.equal(historical.current_number, "Ab-0007");
  assert.equal(historical.active, 0);
  assert.equal(
    (
      await other.call("/items/" + part.itemId, "PATCH", {
        details: { name: "Washer", part_number: "NR0100" },
      })
    ).status,
    409,
  );

  const outsider = await anotherProject(f, { id: "other-owner" });
  assert.deepEqual((await state(outsider)).part_numbers, []);
  ok(
    await outsider.call("/items", "POST", { details: { name: original.name } }),
  );
  assert.equal((await state(outsider)).items[0].part_number, "NR100");
});

test("specific-name duplicates need confirmation, including normalized Unicode and whitespace", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const other = await anotherProject(f);
  ok(await f.call("/items", "POST", { details: { name: "Straße １２" } }));
  const details = { name: "  STRASSE   12 ", short_name: "Fastener" };
  const before = await counts(f.db);
  for (const confirmDuplicateName of [undefined, false, "true"]) {
    const rejected = await other.call("/items", "POST", {
      details,
      confirmDuplicateName,
    });
    assert.equal(rejected.status, 409);
    assert.match(rejected.result.error, /reuse/i);
  }
  assert.deepEqual(await counts(f.db), before);
  const added = ok(
    await other.call("/items", "POST", { details, confirmDuplicateName: true }),
  );
  assert.equal((await state(other)).items[0].part_number, "NR102");
  ok(
    await other.call("/items/" + added.itemId, "PATCH", {
      details: { name: f.details.name, part_number: "NR102" },
    }),
  );
  assert.equal((await state(other)).items[0].name, f.details.name);
});

test("cross-project number races reject the stale create or renumber before any receipt is written", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const other = await anotherProject(f);
  const batch = f.db.batch.bind(f.db);
  for (const renumber of [false, true]) {
    const key = renumber ? "nr000102" : "nr00101";
    const before = await counts(f.db),
      revision = f.revision();
    // Interleave the second project's commit between the first project's
    // allocation read and its command admission, even on synchronous SQLite.
    let claimed = false;
    f.db.batch = async (statements) => {
      const results = await batch(statements);
      if (results[1]?.results[0]?.versions && !claimed) {
        claimed = true;
        ok(await other.call("/items", "POST", manual("Winner " + key, key)));
      }
      return results;
    };
    const response = renumber
      ? await f.call("/items/" + f.itemId, "PATCH", {
          details: { ...f.details, part_number: "NR102" },
        })
      : await f.call("/items", "POST", { details: { name: "Lost race" } });
    assert.equal(claimed, true);
    assert.equal(response.status, 409);
    assert.equal(f.revision(), revision);
    assert.equal((await counts(f.db)).receipts, before.receipts + 1);
    assert.deepEqual(
      (await state(f)).items.map((row) => row.part_number),
      ["NR100"],
    );
  }
  ok(await f.call("/items", "POST", { details: { name: "Retry" } }));
  assert.equal(
    (await state(f)).items.find((row) => row.name === "Retry").part_number,
    "NR103",
  );
});

test("legacy duplicates with identical item IDs stay editable and do not exempt the other project during renumbering", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const other = await anotherProject(f);
  // Recovered copies retain their item IDs and numbers.
  f.db.sqlite
    .prepare(
      `INSERT INTO engine_items(project_id,id,name,part_number,kind,source,fields,created_at)
    SELECT ?,id,name,part_number,kind,source,fields,created_at FROM engine_items WHERE project_id=?`,
    )
    .run(other.projectId, f.projectId);
  f.db.sqlite
    .prepare(
      "INSERT INTO engine_occurrences(project_id,id,item_id) VALUES(?,?,?)",
    )
    .run(other.projectId, crypto.randomUUID(), f.itemId);
  const path = "/items/" + f.itemId;
  const original = itemDetails((await state(f)).items[0]);
  ok(
    await f.call(path, "PATCH", {
      details: { ...original, name: "Edited bracket" },
    }),
  );
  ok(await other.call(path, "PATCH", { build: { quantity: 3 } }));
  for (const project of [f, other])
    assert.equal((await state(project)).items[0].part_number, "NR100");
  ok(
    await f.call(path, "PATCH", {
      details: { ...original, part_number: "NR150" },
    }),
  );
  assert.equal(
    (await f.call(path, "PATCH", { details: original })).status,
    409,
  );
  assert.equal((await state(other)).items[0].part_number, "NR100");
});

test("linked placements share one reservation and only local build fields are editable", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const other = await anotherProject(f);
  const link = ok(
    await other.call("/library-items", "POST", {
      sourceProjectId: f.projectId,
      sourceItemId: f.itemId,
    }),
  );
  const saved = await state(other);
  assert.equal(saved.part_numbers.length, 1);
  assert.equal(saved.part_numbers[0].project_id, f.projectId);
  const details = itemDetails(saved.items[0]);
  const local = "/items/" + link.itemId;
  assert.equal(
    (
      await other.call(local, "PATCH", {
        details: { ...details, name: "Rewritten" },
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await other.call(local + "/revisions", "POST", {
        details,
        entryDetails: { whatChanged: "Different" },
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await f.call("/items/" + f.itemId, "PATCH", {
        details: { ...details, part_number: "NR199" },
      })
    ).status,
    409,
  );
  ok(
    await other.call(local, "PATCH", {
      details,
      build: { quantity: 8, build_status: "ordered" },
    }),
  );
  const edited = await state(other);
  assert.equal(edited.occurrences[0].quantity, 8);
  assert.equal(edited.occurrences[0].build_status, "ordered");
  assert.deepEqual(edited.items, saved.items);
  assert.equal((await state(f)).occurrences[0].quantity, 1);
});
