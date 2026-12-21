import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaultWebsiteSettings,
  normalizeWebsiteSettings,
  visibleFeatures,
} from "../assets/website-settings-model.js";
import {
  readWebsiteSettings,
  websiteSettingsBody,
  websiteSettingsResponse,
} from "../functions/api/website-settings.js";
import { fixture } from "./helpers/project-workspace.mjs";

test("Existing sites keep inventory and purchasing and only booleans are accepted", () => {
  const legacy = { owners: ["Owner"], tags: [], defaultOwner: "Owner" };
  const enabled = {
    inventory: true,
    purchasing: true,
    team: true,
    production: true,
    automation: true,
  };
  assert.deepEqual(visibleFeatures(defaultWebsiteSettings()), enabled);
  assert.deepEqual(visibleFeatures(normalizeWebsiteSettings(legacy)), enabled);
  for (const key of ["showInventory", "showPurchasing"]) {
    for (const invalid of [null, 0, 1, "false", {}])
      assert.throws(
        () => normalizeWebsiteSettings({ ...legacy, [key]: invalid }),
        /inventory or purchasing/,
      );
  }
});

test("An older settings form cannot reset hidden features, and stale changes conflict", async (t) => {
  const { db } = await fixture();
  t.after(() => db.close());
  const update = async (expectedRevision, value) =>
    websiteSettingsResponse(
      db,
      await websiteSettingsBody(
        new Request(
          "https://preview.example.test/api/project-engine/settings",
          {
            method: "PATCH",
            body: JSON.stringify({ expectedRevision, value }),
          },
        ),
      ),
    );
  const original = await readWebsiteSettings(db);
  const hidden = await update(original.revision, {
    ...original,
    showInventory: false,
    showPurchasing: false,
  });
  const edited = await update(hidden.revision, {
    owners: original.owners,
    defaultOwner: original.defaultOwner,
    tags: ["Updated"],
  });
  assert.deepEqual(visibleFeatures(edited), {
    team: true,
    production: true,
    automation: true,
    inventory: false,
    purchasing: false,
  });
  await assert.rejects(
    update(hidden.revision, { ...hidden, showInventory: true }),
    { status: 409 },
  );
  const purchasing = await update(edited.revision, {
    ...edited,
    showPurchasing: true,
  });
  assert.deepEqual(visibleFeatures(purchasing), {
    team: true,
    production: true,
    automation: true,
    inventory: false,
    purchasing: true,
  });
  assert.deepEqual(purchasing.tags, ["Updated"]);
  assert.deepEqual(await readWebsiteSettings(db), purchasing);
});

test("A saved preset must contain five booleans and cannot replace unrelated settings", () => {
  const site = defaultWebsiteSettings();
  const previousFeatures = {
    showInventory: true,
    showPurchasing: false,
    showTeam: true,
    showProduction: false,
    automaticReplenishment: false,
  };
  for (const invalid of [{}, [], { ...previousFeatures, showTeam: "yes" }]) {
    assert.throws(
      () => normalizeWebsiteSettings({ ...site, previousFeatures: invalid }),
      /previous feature selection/,
    );
  }
  const normalized = normalizeWebsiteSettings({
    ...site,
    previousFeatures: { ...previousFeatures, owners: ["Other"] },
  });
  assert.deepEqual(normalized.previousFeatures, previousFeatures);
  assert.deepEqual(normalized.owners, site.owners);
});
