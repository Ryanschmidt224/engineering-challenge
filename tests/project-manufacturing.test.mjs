import { test } from "node:test";
import assert from "node:assert/strict";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import {
  newManufacturingSetup,
  estimateManufacturing,
} from "../assets/manufacturing/model.js";
import { fixture, upload } from "./helpers/project-workspace.mjs";

test("manufacturing keeps estimates, actuals, project templates and photos through edits and a backup restore", async () => {
  const f = await fixture();
  const { call, itemId, projectId, db, env, owner } = f;
  try {
    const endpoint = "/items/" + itemId + "/manufacturing";
    const uid = () => crypto.randomUUID();
    const template = {
      id: uid(),
      name: "Mill a housing",
      text: "Locate the bore from the setup drawing.",
    };
    const bytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=",
      "base64",
    );
    const { fileId } = await upload(f, "setup.png", bytes, "support", {
      contentType: "image/png",
    });
    const mill = {
      id: uid(),
      title: "Mill",
      source: "in-house",
      assignee: "Ryan",
      setup: 69,
      machine: 33,
      labor: 212,
      details: [
        {
          id: uid(),
          kind: "instructions",
          value: template.id,
          photoIds: [fileId],
        },
        {
          id: uid(),
          kind: "document",
          name: "Setup drawing",
          value: "https://example.test/setup.pdf",
        },
        {
          id: uid(),
          kind: "procedure",
          value: "Machine both faces.\nLeave stock for finish grinding.",
        },
      ],
    };
    const setups = ["First side", "Flip and finish", "Side holes", "Final machining"].map(
      (title, index) => ({
        id: uid(),
        title,
        details: index === 0 ? mill.details : [],
      }),
    );
    const service = {
      id: uid(),
      title: "Heat treat",
      source: "outside",
      vendor: "Phx heat treat",
      partCost: null,
      batchCost: 200,
      details: [],
    };
    const build = {
      id: uid(),
      date: "2026-12-01",
      good: 4,
      notes: "Recorded at the machine",
      entries: [{ id: mill.id, title: "Mill", minutes: 920 }],
    };
    const plan = {
      workOrders: true,
      operations: [{ ...mill, details: [mill.details[2]], setups }, service],
      builds: [build],
      quantity: 4,
      rate: 60,
    };
    assert.deepEqual(estimateManufacturing(plan, 4), {
      labor: 917,
      machine: 132,
      outside: 200,
      missingVendorCost: false,
      incomplete: false,
      total: 1117,
    });
    const invalid = async (changes) => {
      const before = f.revision();
      const result = await call(endpoint, "PATCH", {
        plan: changes,
        newTemplates: [template],
      });
      assert.equal(result.status, 400, JSON.stringify(result));
      assert.equal(f.revision(), before);
    };
    await invalid({ ...plan, operations: [mill, { ...service, partCost: 0 }] });
    for (const detail of [
      { ...mill.details[2], value: " " },
      { ...mill.details[2], value: "a".repeat(4001) },
      { ...mill.details[1], name: "a".repeat(121) },
    ])
      await invalid({ ...plan, operations: [{ ...mill, details: [detail] }] });
    await invalid({
      ...plan,
      operations: [
        { ...mill, details: [{ id: uid(), kind: "photo", value: uid() }] },
      ],
    });
    await invalid({
      ...plan,
      operations: [
        { ...mill, details: [{ ...mill.details[0], photoIds: [uid()] }] },
      ],
    });
    await invalid({
      ...plan,
      operations: [
        {
          ...mill,
          details: [{ ...mill.details[1], value: "javascript:example" }],
        },
      ],
    });
    await invalid({
      ...plan,
      operations: [
        {
          ...mill,
          details: [],
          setups: [{ ...setups[0], details: [{ id: uid(), kind: "photo", value: uid() }] }],
        },
      ],
    });
    const { status, result, body } = await call(endpoint, "PATCH", {
      plan,
      newTemplates: [template],
    });
    assert.equal(status, 200, JSON.stringify(result));
    assert.deepEqual(result.plan, plan);
    const replay = await call(
      endpoint,
      "PATCH",
      { plan, newTemplates: [template] },
      { revision: body.expectedRevision, operationId: body.operationId },
    );
    assert.deepEqual(replay.result, result);

    assert.equal(
      (
        await call("/items/" + itemId, "PATCH", {
          details: {
            ...f.details,
            part_number: "NR100",
            name: "New bracket name",
          },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await call("/overview", "PATCH", {
          action: "summary",
          shortSummary: "Edited",
          description: "",
          tags: [],
        })
      ).status,
      200,
    );
    const state = (await call("/state")).result;
    assert.deepEqual(state.items[0].fields.manufacturing, plan);
    assert.deepEqual(
      JSON.parse(state.project.overview).manufacturingTemplates,
      [template],
    );

    const purchased = await call("/items", "POST", {
      details: { name: "Stock bearing", fields: { supply: "purchased" } },
    });
    assert.equal(
      (
        await call(
          "/items/" + purchased.result.itemId + "/manufacturing",
          "PATCH",
          { plan: newManufacturingSetup() },
        )
      ).status,
      400,
    );
    const another = await call("/items", "POST", {
      details: { name: "Next bracket" },
    });
    assert.equal(
      (
        await call(
          "/items/" + another.result.itemId + "/manufacturing",
          "PATCH",
          {
            plan: {
              ...newManufacturingSetup(),
              operations: [{ ...mill, details: [mill.details[0]] }],
            },
          },
        )
      ).status,
      200,
    );

    const base = "https://preview.example.test/api/project-engine/projects/";
    const request = (suffix, options) =>
      handleProjectWorkspace(new Request(base + suffix, options), env, owner);
    const backup = await request(projectId + "/export");
    assert.equal(backup.status, 200, await backup.clone().text());
    const restoredId = uid();
    const restored = await request(restoredId + "/import-copy?name=Recovered", {
      method: "POST",
      headers: {
        "content-type": "application/x-ndjson",
        "x-operation-id": uid(),
        "x-project-revision": "new",
      },
      body: await backup.text(),
    });
    assert.equal(restored.status, 200, await restored.text());
    const copied = await (await request(restoredId + "/state")).json();
    assert.deepEqual(
      copied.items.find((item) => item.id === itemId).fields.manufacturing,
      plan,
    );
    assert.deepEqual(
      JSON.parse(copied.project.overview).manufacturingTemplates,
      [template],
    );
    const image = await request(restoredId + "/files/" + fileId + "?inline=1");
    assert.equal(image.status, 200);
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), bytes);
  } finally {
    db.close();
  }
});
