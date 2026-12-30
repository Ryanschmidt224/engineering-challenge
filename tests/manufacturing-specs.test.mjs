import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaultOperationFields,
  normalizeOperationFields,
  normalizeSpecs,
  specsFor,
  specSummary,
  drawingVersion,
  isVerified,
} from "../assets/manufacturing/spec-model.js";
import {
  defaultWebsiteSettings,
  normalizeWebsiteSettings,
} from "../assets/website-settings-model.js";
import {
  websiteSettingsBody,
  websiteSettingsResponse,
} from "../functions/api/website-settings.js";
import { fixture } from "./helpers/project-workspace.mjs";
import { orderTasks } from "../functions/api/inventory.js";

test("Operation defaults are independent snapshots, including choices and checkbox values", () => {
  const library = normalizeOperationFields(defaultOperationFields());
  const snapshot = specsFor(" order  MATERIAL ", library);
  const sample = specsFor("Anodize", library);
  assert.deepEqual(normalizeSpecs(snapshot), snapshot);
  assert.deepEqual(normalizeSpecs(sample), sample);
  assert.equal(specsFor("Saw", library), undefined);
  library[0].fields[0].defaultValue = "Aluminum";
  library[1].fields[0].options.push("Custom");
  assert.equal(snapshot.fields[0].value, "");
  assert.equal(specsFor("Order material", library).fields[0].value, "Aluminum");
  assert.ok(!sample.fields[0].options.includes("Custom"));
  const check = snapshot.fields.find((f) => f.type === "checkbox");
  check.required = true;
  assert.equal(specSummary(snapshot, []).issues.length, 1);
  check.value = "no";
  const summary = specSummary(snapshot, []);
  assert.deepEqual(summary.entries, [{ label: check.label, value: "No" }]);
  assert.deepEqual(summary.issues, []);
});

test("See Drawing supersedes typed values without losing them or publishing internal documents", () => {
  const specs = specsFor("Anodize");
  const color = specs.fields.find((f) => f.label === "Color");
  const pdf = specs.fields.find((f) => f.type === "document");
  const file = { fileId: crypto.randomUUID(), name: "Fixture Rev A.pdf" };
  const files = [file];
  color.value = "Black";
  color.seeDrawing = true;
  color.required = true;
  assert.ok(specSummary(specs, files).issues.length);
  pdf.value = specs.drawingId = file.fileId;
  pdf.share = false;
  specs.verified = {
    at: new Date().toISOString(),
    by: "Operator",
    version: drawingVersion(files),
  };
  const saved = normalizeSpecs(specs);
  assert.equal(isVerified(saved, files), true);
  const result = specSummary(saved, files);
  assert.deepEqual(result, {
    entries: [{ label: "Color", value: "See Drawing" }],
    issues: [],
    drawingIds: [],
    unverified: false,
  });
  assert.equal(isVerified(saved, []), false);
  assert.equal(
    isVerified(saved, [file, { fileId: crypto.randomUUID(), name: file.name }]),
    false,
  );
  pdf.share = true;
  assert.deepEqual(specSummary(specs, files).drawingIds, [file.fileId]);
  color.seeDrawing = false;
  assert.equal(specSummary(specs, files).entries[0].value, "Black");
});

test("Invalid definitions, arbitrary dropdown choices and unknown display columns are rejected", () => {
  const defs = defaultOperationFields();
  assert.throws(
    () => normalizeOperationFields([...defs, defs[0]]),
    /duplicate/,
  );
  const spec = specsFor("Anodize");
  spec.fields[0].value = "unsupported type";
  assert.throws(() => normalizeSpecs(spec), /option/);
  defs[1].fields[0].options = ["A", " a "];
  assert.throws(() => normalizeOperationFields(defs), /duplicate/);
  const value = defaultWebsiteSettings();
  value.manufacturingDisplay = {
    desktop: ["po"],
    tablet: ["location"],
    phone: ["bogus"],
  };
  assert.throws(() => normalizeWebsiteSettings(value), /columns/);
  assert.throws(
    () =>
      normalizeWebsiteSettings({
        ...defaultWebsiteSettings(),
        manufacturingBatches: "false",
      }),
    /batches/,
  );
});

test("Manufacturing display and operation defaults persist across legacy settings edits, with conflicts guarded", async (t) => {
  const { db } = await fixture();
  t.after(() => db.close());
  const old = await websiteSettingsResponse(db);
  assert.equal(old.manufacturingBatches, false);
  const profile = {
    desktop: ["task", "source", "machine"],
    tablet: ["task"],
    phone: [],
  };
  const defs = defaultOperationFields();
  defs[0].fields[0].defaultValue = "Aluminum";
  const saved = await websiteSettingsResponse(db, {
    expectedRevision: old.revision,
    value: {
      ...old,
      manufacturingDisplay: profile,
      manufacturingBatches: true,
      operationFields: defs,
    },
  });
  const request = new Request("https://example.test/settings", {
    method: "PATCH",
    body: JSON.stringify({
      expectedRevision: saved.revision,
      value: { owners: ["Ryan"], tags: ["Widget"], defaultOwner: "Ryan" },
    }),
  });
  await websiteSettingsResponse(db, await websiteSettingsBody(request));
  const current = await websiteSettingsResponse(db);
  assert.deepEqual(current.operationFields, defs);
  assert.deepEqual(current.manufacturingDisplay, profile);
  assert.equal(current.manufacturingBatches, true);
  assert.deepEqual(current.tags, ["Widget"]);
  await assert.rejects(
    websiteSettingsResponse(db, {
      expectedRevision: saved.revision,
      value: saved,
    }),
    (e) => e.status === 409,
  );
});

test("A buyer needs Purchasing access and a complete specification to place an order from My Work", async () => {
  const buyerId = crypto.randomUUID(),
    vendorId = crypto.randomUUID();
  const identity = {
    personId: buyerId,
    directory: {
      people: [{ id: buyerId, name: "Buyer" }],
      vendors: [{ id: vendorId, name: "Vendor" }],
    },
  };
  const line = {
    specState: { unverified: true, issues: [] },
    specs: [{ label: "Color", value: "Private example" }],
    unitCents: 2500,
  };
  const state = {
    orders: [
      {
        id: crypto.randomUUID(),
        number: "PO-1001",
        routeOrder: true,
        status: "draft",
        buyerId,
        vendorId,
        buyer: "Buyer",
        vendor: "Vendor",
        lines: [line],
      },
    ],
    revision: "r1",
  };
  // Assigning a buyer puts the order in their queue. Department membership
  // is independently required before the buyer can place it.
  const [assigned] = await orderTasks(null, identity, state);
  assert.equal(assigned.action, null);
  identity.directory.people[0].departments = ["Purchasing"];
  const [task] = await orderTasks(null, identity, state);
  assert.equal(task.action, "place");
  assert.equal(task.unverified, true);
  assert.doesNotMatch(JSON.stringify(task), /Private example|2500/);
  line.specState.issues.push("Inspection is required.");
  const [blocked] = await orderTasks(null, identity, state);
  assert.equal(blocked.action, null);
  assert.doesNotMatch(JSON.stringify(blocked), /Inspection is required/);
});

test("Order material updates starter fields without rewriting older values or custom fields", () => {
  const library = defaultOperationFields();
  const fields = library[0].fields;
  assert.deepEqual(
    fields.map((f) => f.label),
    [
      "Material type",
      "Material size",
      "Quantity",
      "Drawing",
      "Material Certs Required?",
      "Special instructions",
    ],
  );
  const cert = fields.find((f) => f.id === "material-certification");
  cert.label = "Material certification";
  cert.defaultValue = "no";
  fields.push(
    {
      ...fields[0],
      id: "material-grade",
      label: "Material grade",
      defaultValue: "6061",
    },
    { ...fields[0], id: "cut-length", label: "Cut length", required: true },
    {
      ...fields[0],
      id: crypto.randomUUID(),
      label: "Stock length",
      required: true,
      defaultValue: "6 in",
      share: false,
    },
  );
  const legacy = specsFor("Order material", library);
  const current = normalizeWebsiteSettings({
    ...defaultWebsiteSettings(),
    operationFields: library,
  });
  const fresh = specsFor("Order material", current.operationFields);
  assert.deepEqual(
    fresh.fields.map((f) => f.label),
    [
      "Material type",
      "Material size",
      "Quantity",
      "Drawing",
      "Material Certs Required?",
      "Special instructions",
      "Stock length",
    ],
  );
  assert.equal(fresh.fields[4].value, "no");
  assert.equal(fresh.fields[6].value, "6 in");
  const saved = normalizeSpecs(legacy);
  assert.deepEqual(saved, legacy);
  const summary = specSummary(saved, []);
  assert.deepEqual(summary.issues, []);
  assert.deepEqual(summary.entries, [
    { label: "Material certification", value: "No" },
    { label: "Material grade", value: "6061" },
  ]);
  const custom = structuredClone(library);
  custom[0].fields.find((f) => f.id === "material-grade").id =
    crypto.randomUUID();
  assert.ok(
    normalizeOperationFields(custom)[0].fields.some(
      (f) => f.label === "Material grade",
    ),
  );
});
