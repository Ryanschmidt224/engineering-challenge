import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "./helpers/project-workspace.mjs";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { initializeWorkshop } from "../functions/api/workshop-db.js";
import { workshopChoices } from "../functions/api/project-workshop.js";

const setup = {
  familyId: "f-resistor",
  expectedFamilyRevision: 2,
  manufacturer: "Fixture",
  mpn: "R100",
  fieldValues: { "f-resistor-resistance": 100 },
};
const create = () => ({
  operationId: crypto.randomUUID(),
  expectedRevision: null,
  details: { name: "Resistor 100 ohms", fields: { supply: "purchased" } },
  workshop: setup,
});
async function start(t) {
  const f = await fixture();
  t.after(() => f.db.close());
  await initializeWorkshop(f.db);
  async function send(method, body, status = 200, owner = f.owner) {
    const response = await handleProjectWorkspace(
      new Request("https://example.test/api/project-engine/library", {
        method,
        headers: { "content-type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      f.env,
      owner,
    );
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data).slice(0, 300));
    return data;
  }
  const read = async (id) =>
    (await send("GET")).items.find((x) => x.itemId === id);
  const patch = (item, workshop) => ({
    operationId: crypto.randomUUID(),
    itemId: item.itemId,
    projectId: item.projectId,
    expectedRevision: item.membershipRevision,
    workshop,
  });
  return {
    ...f,
    send,
    read,
    patch,
    sql: (query, ...values) => f.db.sqlite.prepare(query).get(...values),
  };
}

test("a checked item and its Workshop listing commit together with one number and a retryable receipt", async (t) => {
  const { send, sql, read } = await start(t);
  const body = create(),
    result = await send("POST", body);
  assert.equal(result.listed, true);
  const item = await read(result.itemId);
  assert.equal(item.productId, result.productId);
  assert.equal(item.workshopListed, true);
  assert.ok(item.part_number);
  const details = JSON.parse(
    sql(
      "SELECT fields FROM engine_items WHERE project_id=? AND id=?",
      result.projectId,
      result.itemId,
    ).fields,
  );
  assert.equal(details.mpn, "R100");
  assert.equal(
    details.specs.find((x) => x.field_id === "f-resistor-resistance").value,
    100,
  );
  const product = sql(
    "SELECT * FROM workshop_products WHERE id=?",
    result.productId,
  );
  assert.equal(product.library_project_id, result.projectId);
  assert.equal(product.library_item_id, result.itemId);
  assert.deepEqual(JSON.parse(product.field_values), setup.fieldValues);
  assert.equal(product.manufacturer, "Fixture");
  assert.deepEqual(await send("POST", body), result);
  await send("POST", { ...body, workshop: false }, 409);
  assert.equal(
    sql(
      "SELECT count(*) n FROM workshop_products WHERE library_item_id=?",
      result.itemId,
    ).n,
    1,
  );
});

test("invalid, stale and failed Workshop saves leave neither a numbered item nor a listing", async (t) => {
  const { send, sql, db } = await start(t);
  const body = create();
  await send(
    "POST",
    { ...body, workshop: { ...setup, expectedFamilyRevision: 1 } },
    409,
  );
  await send(
    "POST",
    { ...body, workshop: { ...setup, fieldValues: { nonexistent: 123 } } },
    400,
  );
  await send(
    "POST",
    { ...body, details: { ...body.details, kind: "document" } },
    400,
  );
  db.sqlite.exec(
    "CREATE TRIGGER fail_save BEFORE INSERT ON workshop_products BEGIN SELECT RAISE(ABORT,'synthetic catalog failure'); END;",
  );
  await send("POST", body, 400);
  assert.equal(
    sql("SELECT count(*) n FROM engine_items WHERE name=?", body.details.name)
      .n,
    0,
  );
  assert.equal(
    sql(
      "SELECT count(*) n FROM workshop_products WHERE name=?",
      body.details.name,
    ).n,
    0,
  );
  db.sqlite.exec("DROP TRIGGER fail_save");
  assert.equal((await send("POST", body)).listed, true);
});

test("adding, hiding and restoring a listing respects ownership and leaves saved project details and uses intact", async (t) => {
  const {
    read,
    sql,
    send,
    call,
    db,
    owner,
    patch,
    itemId,
    projectId,
    revision,
  } = await start(t);
  const before = await read(itemId),
    source = sql("SELECT * FROM engine_items WHERE id=?", itemId),
    rev = revision();
  const add = patch(before, setup);
  await send("PATCH", add, 404, { id: "other" });
  await send("PATCH", { ...add, expectedRevision: crypto.randomUUID() }, 409);
  const response = await send("PATCH", add);
  assert.deepEqual(await send("PATCH", add), response);
  await send("PATCH", patch(before, setup), 409);
  const listed = await read(itemId);
  const byProduct = new URLSearchParams({
    family: setup.familyId,
    product: listed.productId,
  });
  const choices = async (id) =>
    (await workshopChoices(db, byProduct, id)).products;
  assert.equal((await choices(owner.id))[0].library_item_id, itemId);
  assert.equal((await choices("other"))[0].library_item_id, undefined);
  const hide = patch(listed, false);
  await send(
    "PATCH",
    { ...hide, projectId: null, itemId: listed.productId },
    404,
  );
  assert.equal((await send("PATCH", hide)).listed, false);
  assert.equal((await choices(owner.id)).length, 0);
  const hidden = await read(itemId);
  assert.equal(hidden.workshopListed, false);
  assert.equal(hidden.part_number, before.part_number);
  assert.deepEqual(hidden.uses, before.uses);
  const preview = await call(
    "/occurrences/" + before.occurrenceId + "/delete-preview",
  );
  assert.equal(preview.result.allowed, false);
  assert.match(preview.result.reason, /Workshop/);
  assert.equal(
    (await call("/delete", "POST", { name: "Bracket build" })).status,
    409,
  );
  assert.equal(
    (await send("PATCH", patch(hidden, true))).productId,
    listed.productId,
  );
  await send("PATCH", hide);
  await send("PATCH", { ...hide, operationId: crypto.randomUUID() }, 409);
  assert.equal((await read(itemId)).workshopListed, true);
  assert.deepEqual(
    sql("SELECT * FROM engine_items WHERE id=?", itemId),
    source,
  );
  assert.equal(
    sql("SELECT revision FROM engine_projects WHERE id=?", projectId).revision,
    rev,
  );
});

test("legacy products retain their identity when membership is restored", async (t) => {
  const { read, send, db, patch } = await start(t);
  db.sqlite.exec(
    "INSERT INTO workshop_products(id,family_id,name) VALUES('classic','f-resistor','Classic')",
  );
  const initial = await read("classic");
  assert.equal(initial.projectId, null);
  assert.equal((await send("PATCH", patch(initial, false))).listed, false);
  const hidden = await read("classic");
  assert.equal(hidden.workshopListed, false);
  assert.equal((await send("PATCH", patch(hidden, true))).productId, "classic");
  assert.equal((await read("classic")).workshopListed, true);
});
