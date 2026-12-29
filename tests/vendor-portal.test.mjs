import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";
import { initializeProjectEngine } from "../functions/api/project-engine-migrations.js";
import { TestD1 } from "./helpers/d1.mjs";
import { TestR2 } from "./helpers/r2.mjs";
import { provisionTestAccount } from "./helpers/accounts.mjs";

const origin = "https://portal.example.test";
const vendorURL = "/api/vendor-portal";
const buyerURL = (order) => "/api/vendor-orders?order=" + order;
const secret = () =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
const model = {
  name: "SP104 Rev B.step",
  url: "https://www.dropbox.com/scl/fi/sample/plate-b.step?rlkey=rev-b&dl=0",
};
const release = {
  label: "B",
  models: [],
  instructions: "Use the released drawing.",
  drawings: [],
};
const contact = {
  contact: "Sam",
  email: "sam@machine.example.test",
};

function request(path, { cookie, token, body, from = origin } = {}) {
  return new Request(origin + path, {
    method: body ? "POST" : "GET",
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(token ? { authorization: "Bearer " + token } : {}),
      ...(body ? { origin: from, "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
const command = (expectedRevision, data) => ({
  ...data,
  operationId: crypto.randomUUID(),
  expectedRevision,
});
async function ok(promise) {
  const response = await promise,
    data = await response.json();
  assert.equal(response.status, 200, data.error);
  return data;
}
async function rejected(promise, allowed = [401]) {
  const response = await promise;
  assert.ok(
    allowed.includes(response.status),
    "Unexpected response " + response.status,
  );
  assert.ok((await response.json()).error);
}
async function setup(t, unit = "pcs") {
  const db = new TestD1(),
    env = {
      WORKSHOP_DB: db,
      PHOTOS: new TestR2(),
      admin_password: "synthetic-portal-test-key",
    };
  t.after(() => db.close());
  // This scenario uses an existing workspace with all features configured.
  await initializeProjectEngine(db);
  const account = async (email, role = "admin") => {
    const response = await provisionTestAccount(
      request("/api/accounts", {
        body: {
          action: "register",
          email,
          password: "portal-fixture-password",
        },
      }),
      env,
      { role },
    );
    return response.headers.get("set-cookie").split(";")[0];
  };
  const cookie = await account("owner@portal.test");
  const fetch = (path, options) =>
    worker.fetch(request(path, options), env, {});
  const team = await ok(fetch("/api/team", { cookie }));
  const { addedId: vendorId } = await ok(
    fetch("/api/team", {
      cookie,
      body: {
        action: "add",
        kind: "vendors",
        name: "Summit Machine",
        expectedRevision: team.revision,
      },
    }),
  );
  const inventory = () => ok(fetch("/api/inventory", { cookie }));
  let state = await inventory();
  async function write(action) {
    state = await ok(
      fetch("/api/inventory", {
        cookie,
        body: command(state.revision, action),
      }),
    );
    return state;
  }
  const { itemId: stockId } = await write({
    action: "saveItem",
    item: {
      name: "Spacer plate",
      sku: "SP104",
      unit,
      initialQuantity: 3,
      location: "Private bin location",
    },
  });
  async function newOrder(placed = true) {
    const { orderId } = await write({
      action: "saveOrder",
      order: {
        vendorId,
        buyerId: team.ownerPersonId,
        notes: "Pack pieces individually.",
        reference: "Internal reference",
        lines: [{ stockId, quantity: 12, unitCents: 3800 }],
      },
    });
    if (placed) await write({ action: "place", orderId });
    return orderId;
  }
  const orderId = await newOrder();
  const token = secret();
  const issue = command("", { action: "issue", ...contact, ...release, token });
  const buyer = (body, id = orderId) => fetch(buyerURL(id), { cookie, body });
  const vendor = (body, key = token) => fetch(vendorURL, { token: key, body });
  return {
    db,
    account,
    cookie,
    fetch,
    inventory,
    write,
    newOrder,
    orderId,
    token,
    issue,
    buyer,
    vendor,
  };
}

test("one invitation exposes only its printed order and shared release, even for two orders with the same vendor", async (t) => {
  const f = await setup(t);
  const fresh = await ok(f.buyer());
  assert.equal(fresh.portal, null);
  assert.equal(fresh.revision, "");
  const issued = await ok(f.buyer(f.issue));
  const otherId = await f.newOrder();
  const otherToken = secret();
  const other = await ok(
    f.buyer(
      command("", {
        ...f.issue,
        token: otherToken,
        instructions: "Second order only",
      }),
      otherId,
    ),
  );
  assert.notEqual(issued.order.number, other.order.number);
  const owner = await ok(
    f.buyer(
      command(issued.revision, {
        action: "private",
        text: "Private buyer memo",
      }),
    ),
  );
  assert.equal(owner.portal.privateNotes[0].text, "Private buyer memo");
  assert.equal(owner.portal.email, contact.email);
  assert.equal(owner.portal.active, true);
  assert.ok(!JSON.stringify(owner).includes(f.token));
  const response = await f.vendor();
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  const view = await ok(response);
  assert.equal(view.order.number, issued.order.number);
  assert.equal(view.order.notes, "Pack pieces individually.");
  assert.deepEqual(view.order.lines, [
    {
      description: "Spacer plate",
      sku: "SP104",
      quantity: 12,
      unit: "pcs",
      unitCents: 3800,
    },
  ]);
  assert.deepEqual(view.portal.models, []);
  const serialized = JSON.stringify(view);
  assert.doesNotMatch(
    serialized,
    /Private bin location|Internal reference|Private buyer memo|privateNotes|vendorId|buyerId|stockId|onHand|receipts|expiresAt|releases|Second order only/,
  );
  for (const hidden of [f.token, otherToken, contact.email, f.orderId, otherId])
    assert.ok(!serialized.includes(hidden));
  assert.deepEqual(
    await ok(f.fetch(vendorURL + "?order=" + otherId, { token: f.token })),
    view,
  );
  await rejected(f.fetch(vendorURL + "?catalog=1", { token: f.token }), [403]);
  await rejected(
    f.fetch(vendorURL + "?file=" + crypto.randomUUID(), { token: f.token }),
    [404],
  );
  assert.equal(
    (await ok(f.vendor(null, otherToken))).portal.instructions,
    "Second order only",
  );
  const stranger = await f.account("other@portal.test");
  await rejected(f.fetch(buyerURL(f.orderId), { cookie: stranger }), [404]);
  for (const cookie of ["", await f.account("team@portal.test", "member")]) {
    await rejected(f.fetch(buyerURL(f.orderId), { cookie, token: f.token }));
  }
  await rejected(f.fetch(vendorURL, { cookie: f.cookie }));
  await rejected(f.fetch(vendorURL + "?token=" + f.token));
  await rejected(f.fetch("/api/inventory", { token: f.token }));
  await rejected(
    f.fetch(vendorURL, {
      token: f.token,
      from: "https://unrelated.example.test",
      body: command(owner.revision, { action: "note", text: "Blocked note." }),
    }),
    [403],
  );
  await rejected(
    f.fetch(buyerURL(f.orderId), {
      cookie: f.cookie,
      from: "https://unrelated.example.test",
      body: command(owner.revision, { action: "revoke" }),
    }),
    [403],
  );
  // A database backup must not become a source of reusable invitation links.
  const tables = f.db.sqlite
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%vendor%'",
    )
    .all();
  assert.ok(tables.length);
  for (const { name } of tables) {
    const rows = f.db.sqlite
      .prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '"')
      .all();
    assert.ok(!JSON.stringify(rows).includes(f.token));
  }
});

test("vendor confirmations and approvals stay on the issued revision without changing the PO or stock", async (t) => {
  const f = await setup(t);
  const before = await f.inventory();
  let current = await ok(f.buyer(f.issue));
  const change = async (actor, action, data) => {
    current = await ok(actor(command(current.revision, { action, ...data })));
  };
  for (const action of [
    "private",
    "issue",
    "renew",
    "revoke",
    "decide",
    "reissue",
    "receive",
    "cancel",
  ]) {
    await rejected(
      f.vendor(command(current.revision, { action, text: "Not allowed" })),
      [403],
    );
  }
  for (const shipDate of ["", "2099-02-30", "2001-01-02"]) {
    await rejected(
      f.vendor(command(current.revision, { action: "confirm", shipDate })),
      [400],
    );
  }
  const confirmation = { shipDate: "2099-02-10", jobNumber: "SM-7381" };
  await change(f.vendor, "confirm", confirmation);
  assert.equal(current.portal.shipDate, confirmation.shipDate);
  assert.equal(current.portal.jobNumber, confirmation.jobNumber);
  assert.ok(current.portal.confirmedAt);
  await change(f.vendor, "note", { text: "Confirm the finish." });
  await change(f.buyer, "note", { text: "Clear anodize." });
  await change(f.vendor, "request", { text: "Ship six pieces early?" });
  assert.equal(current.portal.request.decision, "");
  const buyerTask = async () => {
    const { tasks } = await ok(f.fetch("/api/tasks", { cookie: f.cookie }));
    return tasks.find((task) => task.opId === f.orderId);
  };
  const pending = await buyerTask();
  assert.match(pending.vendorUpdate, /Review vendor request/);
  assert.match(pending.vendorUpdate, /Ship by 2099-02-10/);
  assert.doesNotMatch(
    JSON.stringify(pending),
    /Ship six pieces early|unitCents|sm-7381|plate-b.step/i,
  );
  await rejected(
    f.vendor(
      command(current.revision, { action: "request", text: "Another request" }),
    ),
    [409],
  );
  await change(f.buyer, "decide", {
    decision: "approved",
    reply: "Six early is fine.",
  });
  const approved = await ok(f.vendor());
  assert.doesNotMatch(
    (await buyerTask()).vendorUpdate,
    /Review vendor request/,
  );
  assert.deepEqual(approved.portal.request, {
    text: "Ship six pieces early?",
    decision: "approved",
    reply: "Six early is fine.",
  });
  await change(f.vendor, "request", { text: "Change material?" });
  await change(f.buyer, "decide", {
    decision: "declined",
    reply: "Keep 6061.",
  });
  assert.equal((await ok(f.vendor())).portal.request.decision, "declined");
  await change(f.buyer, "reissue", {
    label: "C",
    drawings: [],
    models: [],
    instructions: "New hole callout.",
  });
  assert.equal(current.portal.releases[0].label, "B");
  assert.equal(
    (await buyerTask()).vendorUpdate,
    "Awaiting vendor confirmation",
  );
  assert.deepEqual(current.portal.releases[0].models, []);
  const { portal } = await ok(f.vendor());
  assert.equal(portal.label, "C");
  assert.equal(portal.request, null);
  assert.equal(portal.shipDate, "");
  assert.ok(!portal.confirmedAt);
  assert.ok(!("releases" in portal));
  assert.deepEqual(portal.models, []);
  assert.ok(!JSON.stringify(portal).includes(model.url));
  const prior = portal.events
    .filter((e) => e.label === "B")
    .map((e) => e.text)
    .join(" ");
  for (const text of [
    "Confirm the finish.",
    "Clear anodize.",
    "Six early is fine.",
    "Keep 6061.",
  ])
    assert.ok(prior.includes(text));
  await rejected(
    f.buyer(command(current.revision, { action: "reissue", ...release })),
    [400],
  );
  await change(f.vendor, "confirm", {
    ...confirmation,
    shipDate: "2099-02-12",
  });
  assert.equal((await ok(f.buyer())).portal.shipDate, "2099-02-12");
  await rejected(
    f.vendor(
      command(current.revision, { action: "note", text: " ".repeat(12) }),
    ),
    [400],
  );
  await rejected(
    f.vendor(
      command(current.revision, { action: "note", text: "x".repeat(2001) }),
    ),
    [400],
  );
  const after = await f.inventory();
  assert.equal(before.revision, after.revision);
  assert.deepEqual(before.items, after.items);
  assert.deepEqual(before.movements, after.movements);
  // Portal summaries are projected alongside a PO at read time only.
  assert.equal(after.orders[0].shipping.ship, "2099-02-12");
  assert.deepEqual(
    before.orders,
    after.orders.map(({ shipping, ...record }) => record),
  );
});

test("invalid invitations, malformed models and Dropbox folders fail before sharing", async (t) => {
  const f = await setup(t);
  const draft = await f.newOrder(false);
  await rejected(f.buyer(f.issue, draft), [409]);
  const badURLs = [
    model.url,
    "https://www.dropbox.com/scl/fo/team/project?dl=0",
    "https://www.dropbox.com/sh/folder/H5BH",
    "http://www.dropbox.com/scl/fi/id/model.step",
    "https://www.dropbox.com.unrelated.test/scl/fi/id/model.step",
  ];
  for (const changes of [
    { email: "missing-domain" },
    { contact: " " },
    { token: "short" },
    { label: " " },
    { instructions: "x".repeat(2001) },
    { models: Array(21).fill(model) },
    ...badURLs.map((url) => ({ models: [{ ...model, url }] })),
  ]) {
    await rejected(
      f.buyer({ ...f.issue, ...changes, operationId: crypto.randomUUID() }),
      [400],
    );
  }
  assert.equal((await ok(f.buyer())).portal, null);
  await rejected(f.vendor());
});

test("a lost response replays once and two competing comments cannot overwrite each other", async (t) => {
  const f = await setup(t);
  const issued = await ok(f.buyer(f.issue));
  assert.deepEqual(await ok(f.buyer(f.issue)), issued);
  const note = command(issued.revision, {
    action: "note",
    text: "Will the due date move?",
  });
  const saved = await ok(f.vendor(note));
  assert.deepEqual(await ok(f.vendor(note)), saved);
  await rejected(f.vendor({ ...note, text: "Another message" }), [409]);
  await rejected(
    f.vendor({ ...note, operationId: crypto.randomUUID() }),
    [409],
  );
  const responses = await Promise.all([
    f.buyer(command(saved.revision, { action: "note", text: "No change." })),
    f.vendor(command(saved.revision, { action: "note", text: "Checking." })),
  ]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const history = (await ok(f.vendor())).portal.events;
  assert.equal(history.filter((e) => e.text === note.text).length, 1);
  assert.equal(history.length, saved.portal.events.length + 1);
});

test("rotating or revoking a link denies both reads and writes through the previous invitation", async (t) => {
  const f = await setup(t);
  const issued = await ok(f.buyer(f.issue));
  const newer = secret();
  const rotated = await ok(
    f.buyer(
      command(issued.revision, { action: "renew", ...contact, token: newer }),
    ),
  );
  assert.equal(rotated.portal.active, true);
  await rejected(f.buyer(f.issue), [409]);
  await rejected(
    f.buyer(
      command(rotated.revision, {
        action: "renew",
        ...contact,
        token: f.token,
      }),
    ),
    [409],
  );
  await rejected(f.vendor());
  await rejected(
    f.vendor(command(rotated.revision, { action: "note", text: "Old link" })),
  );
  assert.equal((await ok(f.vendor(null, newer))).portal.label, "B");
  const revoked = await ok(
    f.buyer(command(rotated.revision, { action: "revoke" })),
  );
  assert.equal(revoked.portal.active, false);
  await rejected(f.vendor(null, newer));
  await rejected(
    f.vendor(
      command(revoked.revision, { action: "note", text: "Revoked link" }),
      newer,
    ),
  );
  assert.equal((await ok(f.buyer())).portal.active, false);
});

test("the invitation expires after 30 days even when the vendor has kept the page open", async (t) => {
  const f = await setup(t);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const issued = await ok(f.buyer(f.issue));
  const day = 86400000;
  t.mock.timers.tick(29 * day);
  await ok(f.vendor());
  t.mock.timers.tick(2 * day);
  await rejected(f.vendor());
  await rejected(
    f.vendor(
      command(issued.revision, { action: "note", text: "Expired link" }),
    ),
  );
});

for (const closing of ["cancel", "receive"])
  test(
    "partial receipt keeps access, " +
      closing +
      " closes it and preserves buyer history",
    async (t) => {
      const f = await setup(t);
      const issued = await ok(f.buyer(f.issue));
      const order = (await f.inventory()).orders[0];
      const receipt = (quantity) => ({
        action: "receive",
        orderId: f.orderId,
        lines: [{ lineId: order.lines[0].id, quantity }],
        note: "Receiving inspection results",
      });
      await f.write(receipt(5));
      const partial = await ok(f.vendor());
      assert.equal(partial.order.status, "partial");
      assert.ok(
        !JSON.stringify(partial).includes("Receiving inspection results"),
      );
      await f.write(
        closing === "receive"
          ? receipt(7)
          : { action: "cancel", orderId: f.orderId },
      );
      await rejected(f.vendor());
      await rejected(
        f.vendor(
          command(issued.revision, { action: "note", text: "Closed order" }),
        ),
      );
      const history = await ok(f.buyer());
      assert.equal(history.portal.label, "B");
      assert.equal(history.portal.active, false);
      assert.equal(
        history.order.status,
        closing === "cancel" ? "cancelled" : "received",
      );
    },
  );

test("a vendor update in flight cannot be committed after the buyer closes the PO", async (t) => {
  const f = await setup(t);
  const issued = await ok(f.buyer(f.issue));
  const originalBatch = f.db.batch.bind(f.db);
  // Close the order after the vendor read but before the guarded write.
  f.db.batch = async (statements) => {
    f.db.batch = originalBatch;
    await f.write({ action: "cancel", orderId: f.orderId });
    return originalBatch(statements);
  };
  await rejected(
    f.vendor(command(issued.revision, { action: "note", text: "Late note" })),
    [409],
  );
  const latest = await ok(f.buyer());
  assert.equal(latest.order.status, "cancelled");
  assert.equal(latest.revision, issued.revision);
  assert.equal(latest.portal.active, false);
  assert.deepEqual(latest.portal.events, issued.portal.events);
});

test("Pausing purchasing suspends active vendor links and messages without erasing the order or issuing another link", async (t) => {
  const f = await setup(t);
  await initializeProjectEngine(f.db);
  const live = await ok(f.buyer(f.issue));
  const before = await ok(f.vendor());
  const toggle = (enabled) =>
    f.db.sqlite
      .prepare(
        "UPDATE website_settings SET revision=?, value=json_set(value,'$.showPurchasing',json(?)) WHERE id='global'",
      )
      .run(crypto.randomUUID(), JSON.stringify(enabled));
  toggle(false);
  await rejected(f.buyer(), [409]);
  await rejected(f.vendor());
  await rejected(
    f.vendor(command(live.revision, { action: "note", text: "Received." })),
  );
  toggle(true);
  assert.deepEqual(await ok(f.vendor()), before);
  const sent = await ok(
    f.vendor(command(live.revision, { action: "note", text: "Received." })),
  );
  assert.notEqual(sent.revision, live.revision);
});

test("Shipment notices require confirmation, cap split quantities, resist retries and leave receipts unchanged", async (t) => {
  const f = await setup(t);
  const initial = await f.inventory();
  let state = await ok(f.buyer(f.issue));
  const payload = {
    action: "ship",
    line: 0,
    quantity: 4,
    tracking: "Carton A",
  };
  await rejected(f.vendor(command(state.revision, payload)), [409]);
  state = await ok(
    f.vendor(
      command(state.revision, { action: "confirm", shipDate: "2099-01-01" }),
    ),
  );
  for (const invalid of [
    { line: -1 },
    { line: 1 },
    { quantity: 0 },
    { quantity: 13 },
    { quantity: 1.00001 },
    { quantity: 0.5 },
  ]) {
    await rejected(
      f.vendor(command(state.revision, { ...payload, ...invalid })),
      [400],
    );
  }
  const ship = command(state.revision, payload);
  state = await ok(f.vendor(ship));
  assert.deepEqual(await ok(f.vendor(ship)), state);
  assert.deepEqual(state.portal.remaining, [8]);
  await rejected(
    f.vendor(command(state.revision, { ...payload, quantity: 9 })),
    [400],
  );
  state = await ok(
    f.vendor(command(state.revision, { ...payload, quantity: 8 })),
  );
  assert.deepEqual(state.portal.remaining, [0]);
  const buyer = await ok(f.buyer());
  assert.equal(buyer.portal.shipments.length, 2);
  assert.equal(buyer.portal.shipments[0].tracking, "Carton A");
  const final = await f.inventory();
  assert.equal(initial.revision, final.revision);
  assert.deepEqual(initial.items, final.items);
  assert.equal(final.orders[0].status, "ordered");
  assert.equal(final.orders[0].shipping.shipped, 12);
  assert.equal(final.orders[0].shipping.shipmentCount, 2);
});

test("Revising an RFQ turns an unexpired PO invitation into a stop notice without files, replies or shipment actions", async (t) => {
  const f = await setup(t);
  const issued = await ok(f.buyer(f.issue));
  const update = (changes) =>
    f.db.sqlite
      .prepare(
        "UPDATE inventory_records SET payload=json_patch(payload,?) WHERE kind='orders' AND id=?",
      )
      .run(JSON.stringify(changes), f.orderId);
  update({
    rfqId: crypto.randomUUID(),
    rfqRevision: "B",
    rfqTerms: "Buyer and vendor agreed",
    rfqLeadDays: 5,
  });
  const released = await ok(f.vendor());
  assert.equal(released.order.rfqTerms, "Buyer and vendor agreed");
  assert.equal(released.order.rfqLeadDays, 5);
  await rejected(
    f.buyer(
      command(issued.revision, { ...release, label: "C", action: "reissue" }),
    ),
    [409],
  );
  update({ status: "cancelled", rfqRevisionCancelled: true });
  const notice = await ok(f.vendor());
  assert.deepEqual(notice, {
    order: { number: issued.order.number, status: "cancelled" },
    cancelled: true,
    revision: issued.revision,
    portal: null,
  });
  for (const change of [
    { action: "confirm", shipDate: "2099-01-01" },
    { action: "ship", line: 0, quantity: 1 },
    { action: "note", text: "Old reply" },
  ])
    await rejected(f.vendor(command(issued.revision, change)), [410]);
  await rejected(
    f.fetch(vendorURL + "?file=" + crypto.randomUUID(), { token: f.token }),
    [410],
  );
  const archive = await ok(f.buyer());
  assert.equal(archive.portal.active, false);
  assert.equal(archive.portal.instructions, release.instructions);
  f.db.sqlite.exec(
    "UPDATE vendor_portals SET expires_at='2000-01-01T00:00:00Z'",
  );
  await rejected(f.vendor());
});

test("Measured stock allows fractions. Buyer corrections retain the original notice and cannot erase receipts", async (t) => {
  const f = await setup(t, "ft");
  const issued = await ok(f.buyer(f.issue));
  const confirmed = await ok(
    f.vendor(
      command(issued.revision, { action: "confirm", shipDate: "2099-01-01" }),
    ),
  );
  const ship = (rev, quantity) =>
    ok(f.vendor(command(rev, { action: "ship", line: 0, quantity })));
  const sent = await ship(confirmed.revision, 0.125);
  assert.deepEqual(sent.portal.remaining, [11.875]);
  const undo = command(sent.revision, {
    action: "voidShipment",
    index: 0,
    text: "Wrong order.",
  });
  await rejected(f.vendor(undo), [403]);
  await rejected(f.buyer({ ...undo, text: "" }), [400]);
  const fixed = await ok(f.buyer(undo));
  assert.deepEqual(await ok(f.buyer(undo)), fixed);
  assert.deepEqual(fixed.portal.remaining, [12]);
  assert.deepEqual(fixed.portal.shipments, []);
  assert.match(fixed.portal.events.at(-1).text, /0.125 ft.*Wrong order/);
  const { payload } = f.db.sqlite
    .prepare("SELECT payload FROM vendor_portals WHERE order_id=?")
    .get(f.orderId);
  assert.equal(JSON.parse(payload).voidedShipments[0].original.quantity, 0.125);
  const right = await ship(fixed.revision, 2.5);
  const lineId = (await f.inventory()).orders[0].lines[0].id;
  await f.write({
    action: "receive",
    orderId: f.orderId,
    lines: [{ lineId, quantity: 1.5 }],
  });
  await rejected(
    f.buyer(
      command(right.revision, {
        action: "voidShipment",
        index: 0,
        text: "Too late",
      }),
    ),
    [409],
  );
  const current = await ok(f.buyer());
  assert.deepEqual(current.portal.voidable, []);
  assert.equal(current.portal.shipments[0].quantity, 2.5);
});
