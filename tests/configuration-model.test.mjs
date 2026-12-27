import { test } from "node:test";
import assert from "node:assert/strict";
import {
  configurationOptions,
  configurationPrice,
  configurationSnapshot,
  defaultSelection,
  selectOption,
  selectionFor,
  validateConfiguration,
} from "../assets/configuration-model.js";

function catalog() {
  const items = ["bench", "large", "pc", "pro", "wire", "spare"].map((id) => ({
    id,
    name: id,
    sku: id,
    unit: "pcs",
    partId: "part-" + id,
  }));
  const collections = [{ id: "parts", partIds: items.map((i) => i.partId) }];
  const group = (name, mode, ...ids) => ({
    name,
    collectionId: "parts",
    mode,
    options: ids.map((stockId) => ({
      stockId,
      quantity: stockId === "wire" ? 2 : 1,
      deltaCents:
        { bench: -1000, large: 2000, pro: 300, wire: 100, spare: 500 }[
          stockId
        ] || 0,
    })),
  });
  const rule = {
    id: "cfg",
    revision: 1,
    number: "A100",
    kind: "Kit",
    name: "Workstation",
    batch: 2,
    days: { standard: 2 },
    baseCents: 10000,
    groups: [
      group("Machine", "one", "bench", "large"),
      group("Computer", "one", "pc", "pro"),
      group("Harness", "required", "wire"),
      group("Accessories", "optional", "spare"),
    ],
    blocked: [
      ["large", "pc"],
      ["large", "spare"],
    ],
    presets: [],
  };
  const state = { items, configurations: [rule] };
  return {
    rule,
    state,
    collections,
    validate: () => validateConfiguration(rule, state, collections),
  };
}

test("selecting a machine suggests a compatible computer and preserves mandatory items", () => {
  const { rule, validate } = catalog();
  const clean = validate();
  assert.equal(configurationOptions(clean).length, 6);
  const a = defaultSelection(clean);
  assert.deepEqual(a, ["bench", "pc", "wire"]);
  const b = selectOption(rule, a, "spare");
  assert.equal(configurationPrice(rule, b), 9600);
  assert.deepEqual(selectOption(rule, b, "spare"), a);
  const c = selectOption(rule, b, "large");
  assert.deepEqual(c, ["large", "pro", "wire"]);
  assert.equal(configurationPrice(rule, c), 12400);
  assert.equal(
    selectionFor(rule, c).find((o) => o.stockId === "wire").quantity,
    2,
  );
  assert.throws(
    () => selectionFor(rule, ["large", "pc", "wire"]),
    /incompatible/,
  );
  assert.throws(() => selectionFor(rule, ["large", "pro"]), /required/);
  assert.throws(
    () => selectionFor(rule, ["large", "pro", "wire", "wire"]),
    /only once/,
  );
  assert.throws(
    () => selectionFor(rule, ["large", "pro", "pc", "wire"]),
    /exactly one/,
  );
  assert.throws(
    () => selectionFor(rule, ["large", "pro", "wire", "other"]),
    /no longer/,
  );
});

test("the constraint search backtracks across three choice groups and rejects unreachable offers", () => {
  const { rule, validate } = catalog();
  rule.groups.splice(2, 2, {
    name: "Cable",
    mode: "one",
    collectionId: "parts",
    options: [
      { stockId: "wire", quantity: 1, deltaCents: 0 },
      { stockId: "spare", quantity: 1, deltaCents: 0 },
    ],
  });
  rule.blocked = [
    ["bench", "pc"],
    ["pro", "wire"],
    ["bench", "spare"],
  ];
  assert.deepEqual(defaultSelection(rule), ["large", "pc", "wire"]);
  assert.throws(validate, /No compatible build includes bench/);
  rule.blocked.pop();
  assert.deepEqual(defaultSelection(validate()), ["bench", "pro", "spare"]);
  rule.blocked.push(["pc", "bench"]);
  assert.throws(validate, /only once/);
});

test("saved choices use numbered tracked stock and enforce price, quantity, timing and preset limits", () => {
  const { state, rule, validate, collections } = catalog();
  const first = state.items[0];
  first.projectId = "source";
  first.itemId = "placement";
  state.partAliases = { "source/placement": first.partId };
  delete first.partId;
  assert.equal(
    configurationSnapshot(state, { ...rule, selection: defaultSelection(rule) })
      .parts[0].partId,
    "part-bench",
  );
  validate();
  const check = (change, re) => {
    const draft = structuredClone(rule);
    change(draft);
    assert.throws(() => validateConfiguration(draft, state, collections), re);
  };
  check((d) => (d.groups[0].options[0].quantity = 0), /quantity/);
  check((d) => (d.baseCents = 1), /base price/);
  check((d) => (d.baseCents = 999999999), /base price/);
  check((d) => (d.days.p2 = 0.2), /workdays/);
  check((d) => (d.batch = 0), /batch/);
  check((d) => (d.groups[1].options[0].stockId = "bench"), /once/);
  check(
    (d) =>
      (d.presets = [{ name: "Wrong", selection: ["large", "pc", "wire"] }]),
    /incompatible/,
  );
  check(
    (d) =>
      (d.presets = ["Light", "light"].map((name) => ({
        name,
        selection: defaultSelection(rule),
      }))),
    /distinct name/,
  );
  check((d) => (d.groups[0].collectionId = "missing"), /existing collection/);
  check((d) => d.groups.forEach((g) => (g.mode = "optional")), /required/);
  check((d) => (d.number = " Pc "), /unique/);
  first.archived = true;
  assert.throws(validate, /active stock/);
  first.archived = false;
  first.unit = "feet";
  assert.throws(validate, /pieces/);
  first.unit = "pcs";
  collections[0].partIds.shift();
  assert.throws(validate, /no longer in the collection/);
});
