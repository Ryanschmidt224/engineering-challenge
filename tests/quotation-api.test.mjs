import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "../worker.js";
import { loadInventory } from "../functions/api/inventory-store.js";
import { fixture, origin, valid } from "./helpers/sales.mjs";

const token = () =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
const answer = {
  name: "Test buyer",
  reference: "Customer PO 77",
  acceptLines: [2],
  declineLines: [],
};

async function offer(t) {
  const f = await fixture(t);
  const part = {
    kind: "stock",
    stockId: f.stockId,
    quantity: 2,
    fixedCents: 2210,
    material: 7,
  };
  const { quoteId } = await f.draft({
    lines: [
      { ...part, group: "A" },
      { ...part, fixedCents: 2010 },
      {
        kind: "service",
        description: "Mark batch",
        group: "a",
        unit: "lot",
        quantity: 1,
        fixedCents: 300,
        leadDays: 1,
      },
    ],
  });
  const secret = token();
  const publish = (value) =>
    f.write({ action: "shareQuote", quoteId, token: value });
  await f.write({ action: "sendQuote", quoteId });
  await publish(secret);
  const read = () => loadInventory(f.db, f.ownerId);
  // These requests deliberately have no owner session. Exercise the Worker
  // dispatch and the same revision gate as the shop's inventory screen.
  async function request(status, body, options = {}) {
    const method = options.method ?? (body === undefined ? "GET" : "POST");
    const response = await worker.fetch(
      new Request(origin + "/api/quotation", {
        method,
        headers: {
          origin,
          authorization: "Bearer " + quoteId + "." + (options.token ?? secret),
          "content-type": "application/json",
          ...options.headers,
        },
        ...(body !== undefined && {
          body: typeof body === "string" ? body : JSON.stringify(body),
        }),
      }),
      f.env,
    );
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    assert.match(response.headers.get("cache-control"), /no-store/);
    return result;
  }
  return { ...f, quoteId, read, request, publish, secret };
}

test("A customer link shows only the offer, never costs, stock, owner or private IDs", async (t) => {
  const { request, read, secret, quoteId, api, pack } = await offer(t);
  const before = await read();
  const quote = await request(200);
  assert.equal(quote.customer, "Test customer");
  assert.deepEqual(
    quote.lines.map((l) => l.unitCents),
    [2210, 2010, 300],
  );
  assert.deepEqual(
    quote.lines.map((l) => l.days),
    [0, 5, 1],
  );
  assert.deepEqual(
    Object.keys(quote).sort(),
    [
      "customer",
      "number",
      "revision",
      "date",
      "notes",
      "valid",
      "rfq",
      "totalCents",
      "ready",
      "lines",
    ].sort(),
  );
  for (const l of quote.lines) {
    assert.deepEqual(
      Object.keys(l).sort(),
      [
        "lineNo",
        "sku",
        "description",
        "partRevision",
        "unit",
        "quantity",
        "unitCents",
        "totalCents",
        "days",
        "ready",
        "priority",
        "group",
        "approval",
        "kind",
      ].sort(),
    );
  }
  assert.ok(!JSON.stringify(before).includes(secret));
  assert.ok(!JSON.stringify(quote).includes(quoteId));
  await request(404, undefined, { headers: { authorization: "" } });
  await request(404, undefined, { token: token() });
  await request(404, answer, { token: token() });
  await request(403, answer, {
    headers: { origin: "https://other.example.test" },
  });
  await request(405, undefined, { method: "DELETE" });
  await api(pack({ action: "shareQuote", quoteId, token: token() }), 401, "");
  assert.deepEqual(await read(), before);
});

test("Partial replies preserve terms, recheck only approved demand, and leave every inventory row alone", async (t) => {
  const { request, read, stockId } = await offer(t);
  const { revision, quotes, ...inventory } = await read();
  assert.equal(quotes[0].lines[1].fromStock, 1);
  await request(200, {
    ...answer,
    action: "convertQuote",
    stockId,
    quantity: 9,
    unitCents: 5,
  });
  const {
    revision: next,
    quotes: [saved],
    ...after
  } = await read();
  assert.notEqual(next, revision);
  assert.deepEqual(after, inventory);
  assert.deepEqual(
    saved.lines.map((l) => l.approval),
    ["pending", "accepted", "pending"],
  );
  const accepted = saved.lines[1];
  assert.equal(accepted.quantity, 2);
  assert.equal(accepted.unitCents, 2010);
  assert.equal(accepted.reference, answer.reference);
  assert.match(accepted.acceptedBy, /Test buyer/);
  assert.equal(accepted.acceptedStock, 2);
  assert.equal(accepted.fromStock, 1);
  await request(409, answer);
  assert.equal((await read()).revision, next);
  await request(200, { ...answer, acceptLines: [], declineLines: [1, 3] });
  const publicCopy = await request(200);
  assert.deepEqual(
    publicCopy.lines.map((l) => l.approval),
    ["declined", "accepted", "declined"],
  );
  assert.ok(!JSON.stringify(publicCopy).includes(answer.reference));
  const {
    revision: finalRevision,
    quotes: finalQuotes,
    ...finalInventory
  } = await read();
  assert.notEqual(finalRevision, next);
  assert.equal(finalQuotes[0].stage, "accepted");
  assert.deepEqual(finalInventory, inventory);
});

test("Malformed, duplicate and split-group decisions do not change the ledger", async (t) => {
  const { request, read } = await offer(t);
  const before = await read();
  await request(400, "{");
  await request(400, answer, { headers: { "content-type": "text/plain" } });
  await request(413, "x".repeat(4097));
  for (const input of [
    { name: " " },
    { reference: " " },
    { acceptLines: [] },
    { declineLines: null },
    { acceptLines: [1.5] },
    { acceptLines: ["2"] },
  ])
    await request(400, { ...answer, ...input });
  for (const input of [
    { acceptLines: [2, 2] },
    { declineLines: [2] },
    { acceptLines: [0] },
    { acceptLines: [4] },
    { acceptLines: [1] },
    { acceptLines: [1], declineLines: [3] },
  ])
    await request(409, { ...answer, ...input });
  assert.deepEqual(await read(), before);
  await request(200, { ...answer, acceptLines: [1, 2, 3] });
  assert.ok((await request(200)).lines.every((l) => l.approval === "accepted"));
});

test("Replaced, revoked and superseded links cannot read or change the sale", async (t) => {
  const { publish, request, quoteId, write, read } = await offer(t);
  const replacement = token();
  await publish(replacement);
  await request(404);
  await request(404, answer);
  await request(200, undefined, { token: replacement });
  await write({ action: "shareQuote", quoteId, revoke: true });
  await request(404, undefined, { token: replacement });
  await request(404, answer, { token: replacement });
  const latest = token();
  await publish(latest);
  const { quoteId: newId } = await write({ action: "reviseQuote", quoteId });
  await write({ action: "sendQuote", quoteId: newId });
  const before = await read();
  assert.equal(
    before.quotes.find((q) => q.id === newId).approvalHash,
    undefined,
  );
  await request(404, undefined, { token: latest });
  await request(404, answer, { token: latest });
  assert.deepEqual(await read(), before);
});

test("A quote remains valid through its final shop day and expires at Phoenix midnight", async (t) => {
  const { request, read } = await offer(t);
  const before = await read();
  // Arizona is UTC-7 all year. Keep the clock local to this test.
  const midnight = Date.parse(valid + "T00:00:00-07:00") + 86400000;
  t.mock.timers.enable({ apis: ["Date"], now: midnight - 1 });
  await request(200);
  t.mock.timers.tick(1);
  await request(404);
  await request(404, answer);
  assert.deepEqual(await read(), before);
});

test("A complete decline remains readable as a receipt but cannot be changed", async (t) => {
  const { request, read } = await offer(t);
  await request(200, { ...answer, acceptLines: [], declineLines: [1, 2, 3] });
  const saved = await read();
  assert.equal(saved.quotes[0].stage, "declined");
  assert.ok((await request(200)).lines.every((l) => l.approval === "declined"));
  await request(409, answer);
  assert.deepEqual(await read(), saved);
});
