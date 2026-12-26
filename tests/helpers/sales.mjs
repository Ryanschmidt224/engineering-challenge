import assert from "node:assert/strict";
import worker from "../../worker.js";
import { initializeProjectEngine } from "../../functions/api/project-engine-migrations.js";
import { finishDate } from "../../assets/quote-model.js";
import { TestD1 } from "./d1.mjs";
import { TestR2 } from "./r2.mjs";
import { provisionTestAccount } from "./accounts.mjs";

export const origin = "https://sales.example.test";
export const today = new Date().toISOString().slice(0, 10);
export const dueDate = finishDate(today, 14);
export const valid = finishDate(today, 30);
export async function fixture(t, item = {}) {
  const db = new TestD1();
  t.after(() => db.close());
  const env = {
    WORKSHOP_DB: db,
    PHOTOS: new TestR2(),
    admin_password: "synthetic-sales-secret",
  };
  const req = (path, cookie, body, method) =>
    new Request(origin + path, {
      method: method ?? (body ? "POST" : "GET"),
      headers: { origin, cookie, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const owner = (
    await provisionTestAccount(
      req("/api/accounts", "", {
        action: "register",
        email: "owner@sales.test",
        password: "synthetic-sales-password",
      }),
      env,
      { role: "admin" },
    )
  ).headers
    .get("set-cookie")
    .split(";")[0];
  await initializeProjectEngine(db);
  let state;
  const api = async (body, status = 200, cookie = owner, query = "") => {
    const response = await worker.fetch(
      req("/api/inventory" + query, cookie, body),
      env,
    );
    const result = await response.json();
    assert.equal(
      response.status,
      status,
      (body?.action || "GET") + ": " + (result.error || "unexpected success"),
    );
    if (status === 200 && !query) state = result;
    return result;
  };
  const pack = (data) => ({
    ...data,
    operationId: crypto.randomUUID(),
    expectedRevision: state.revision,
  });
  const write = (data, status) => api(pack(data), status);
  await api();
  const { itemId: stockId } = await write({
    action: "saveItem",
    item: {
      sku: "A1",
      name: "Slide",
      unit: "pcs",
      initialQuantity: 3,
      leadDays: 5,
      ...item,
    },
  });
  const { owner_id: ownerId } = db.sqlite
    .prepare("SELECT owner_id FROM inventory_heads")
    .get();
  const quote = {
    customer: "Test customer",
    rfq: "RFQ 33",
    stockId,
    quantity: 4,
    priority: "p2",
    requested: dueDate,
    valid,
    material: 138,
    setup: 90,
    cycle: 60,
    rate: 96,
    service: 24,
    extra: 0,
    margin: 30,
    notes: "Delivery by pickup.",
  };
  const draft = (delta = {}, status = 200) =>
    write(
      { action: "saveQuote", date: today, quote: { ...quote, ...delta } },
      status,
    );
  const approve = async (quoteId) => {
    await write({ action: "sendQuote", quoteId, date: today });
    return write({
      action: "acceptQuote",
      quoteId,
      date: today,
      reference: "PO-84",
    });
  };
  return {
    db,
    env,
    api,
    write,
    pack,
    quote,
    ownerId,
    draft,
    approve,
    stockId,
    read: () => state,
    call: async (path, body, method) => {
      const response = await worker.fetch(
        req(
          path,
          owner,
          body && { operationId: crypto.randomUUID(), ...body },
          method,
        ),
        env,
      );
      const result = await response.json();
      assert.equal(response.status, 200, path + " " + result.error);
      return result;
    },
  };
}
