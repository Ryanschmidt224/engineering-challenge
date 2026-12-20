import assert from "node:assert/strict";
import { test } from "node:test";
import { engineFixture, engineOrigin } from "./helpers/project-engine.mjs";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { allocatePartNumber } from "../assets/project-item-model.js";
import { normalizeOverview } from "../assets/project-overview-model.js";
import { ok } from "./helpers/project-destination.mjs";

test("new projects derive their prefix from the reserved number and keep it across retries", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const base = engineOrigin + "/api/project-engine/projects/";
  const create = async (id, body) =>
    handleProjectWorkspace(
      new Request(base + id, {
        method: "POST",
        headers: { origin: engineOrigin },
        body: JSON.stringify({ name: "Cell", expectedRevision: null, ...body }),
      }),
      f.env,
      f.owner,
    );
  const body = { operationId: crypto.randomUUID(), digits: 4 };
  const id = crypto.randomUUID();
  const saved = await create(id, body);
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), await (await create(id, body)).json());
  const project = (
    await (
      await handleProjectWorkspace(
        new Request(base + id + "/state"),
        f.env,
        f.owner,
      )
    ).json()
  ).project;
  assert.equal(project.prefix, "P" + project.project_number + "-");
  assert.equal(allocatePartNumber(project, []), "P1002-1000");
  assert.equal(allocatePartNumber(project, [], true, "main"), "P1002-0000");
  assert.equal(allocatePartNumber(project, ["P1002-001"], true), "P1002-0002");
  assert.equal(normalizeOverview(project.overview).extendedNumbering, true);
  for (const prefix of ["mx", "IT", "P1002-", "", "P1234"]) {
    const response = await create(crypto.randomUUID(), {
      operationId: crypto.randomUUID(),
      automaticPrefix: false,
      prefix,
    });
    assert.equal(response.status, 400);
  }
  assert.equal(
    (
      await create(crypto.randomUUID(), {
        operationId: crypto.randomUUID(),
        automaticPrefix: false,
        prefix: "AX",
      })
    ).status,
    200,
  );
});

test("general items share one IT series and the main assembly slot is unique and root-only", async (t) => {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const standalone = await handleProjectWorkspace(
    new Request(engineOrigin + "/api/project-engine/library", {
      method: "POST",
      headers: { origin: engineOrigin },
      body: JSON.stringify({
        operationId: crypto.randomUUID(),
        expectedRevision: null,
        details: { name: "Camera" },
      }),
    }),
    f.env,
    f.owner,
  );
  assert.equal(standalone.status, 200);
  ok(
    await f.call("/items", "POST", {
      numberSeries: "general",
      details: { name: "Pin" },
    }),
  );
  const assembly = {
    numberSeries: "main",
    details: { name: "Base", is_assembly: true },
  };
  const main = ok(await f.call("/items", "POST", assembly));
  for (const data of [
    { ...assembly, parentId: main.occurrenceId },
    assembly,
    { ...assembly, numberSeries: "general" },
    { numberSeries: "main", details: { name: "Pin B" } },
    { assignNumber: false, details: { name: "Invalid", part_number: "MX002" } },
  ])
    assert.equal((await f.call("/items", "POST", data)).status, 400);
  const state = ok(await f.call("/state"));
  assert.deepEqual(state.items.map((i) => i.part_number).sort(), [
    "IT1001",
    "MX000",
  ]);
  assert.ok(state.part_numbers.some((n) => n.part_number === "IT1000"));
});
