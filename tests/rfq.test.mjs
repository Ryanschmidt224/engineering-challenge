import assert from "node:assert/strict";
import { test } from "node:test";
import { vendorCopyType } from "../assets/cad-vendor-model.js";
import { fixture, upload } from "./helpers/project-workspace.mjs";
import { seedLegacyBuild } from "./helpers/legacy-build.mjs";
import { provisionTestAccount } from "./helpers/accounts.mjs";
import { emptyManufacturing } from "../assets/manufacturing/model.js";
import worker from "../worker.js";

const origin = "https://example.test";
const id = () => crypto.randomUUID();
const token = () =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
const attachment = {
  name: "Price.pdf",
  data: btoa("%PDF-1.4\nsynthetic document\n%%EOF\n"),
};

async function setup(t) {
  const f = await fixture();
  const { db, env, owner, projectId, itemId } = f;
  t.after(() => db.close());
  env.admin_password = "synthetic-team-test";
  let cookie = "";
  function request(path, body, auth) {
    return new Request(origin + "/api/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        origin,
        ...(auth === undefined
          ? { cookie }
          : { authorization: "Bearer " + auth }),
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  }
  const response = await provisionTestAccount(
    request("accounts", {
      action: "register",
      email: "owner@example.test",
      password: "synthetic-fixture-pass",
    }),
    env,
    { role: "admin" },
  );
  cookie = response.headers.get("set-cookie").split(";")[0];
  owner.id = (await response.json()).user.id;
  db.sqlite
    .prepare("UPDATE engine_projects SET owner_id=? WHERE id=?")
    .run(owner.id, projectId);
  const send = async (path, body, auth) =>
    worker.fetch(request(path, body, auth), env, {});
  async function api(path, body, expected = 200, auth) {
    const res = await send(path, body, auth),
      data = await res.json();
    assert.equal(res.status, expected, JSON.stringify(data).slice(0, 350));
    return data;
  }
  const buyerId = (await api("team")).ownerPersonId;
  const vendors = [];
  for (const name of ["Outside Shop", "Machine House"]) {
    const dir = await api("team");
    const v = await api("team", {
      action: "add",
      kind: "vendors",
      name,
      expectedRevision: dir.revision,
    });
    vendors.push({ id: v.addedId, token: token() });
  }
  const opId = id();
  seedLegacyBuild(
    { db, projectId, itemId },
    {
      ...emptyManufacturing(),
      quantity: 4,
      operations: [
        {
          title: "Anodize",
          source: "outside",
          id: opId,
          vendorId: vendors[0].id,
          vendor: "Outside Shop",
          assigneeId: buyerId,
          assignee: "Ryan",
          details: [],
        },
        {
          title: "Inspect",
          source: "in-house",
          id: id(),
          assignee: "Wes",
          details: [],
        },
      ],
    },
  );
  async function cmd(data) {
    const { revision } = await api("inventory");
    return { operationId: id(), expectedRevision: revision, ...data };
  }
  const write = async (data, status) =>
    api("inventory", await cmd(data), status);
  const stock = await write({
    action: "saveItem",
    item: {
      sku: "P101",
      name: "Square",
      unit: "pcs",
      initialQuantity: 3,
      location: "Private shelf",
    },
  });
  const requestFields = {
    vendors,
    scope: "finished",
    stockId: stock.itemId,
    quantity: 4,
    revision: "A",
    due: "2030-01-08",
    instructions: "Finish to drawing.",
  };
  let rfqId;
  async function issue(patch = {}, status = 200) {
    const data = await write(
      {
        action: "rfq",
        task: "issue",
        rfqId,
        rfq: { ...requestFields, ...patch },
      },
      status,
    );
    if (data.rfqId) rfqId = data.rfqId;
    return data;
  }
  const manage = (task, extra = {}, expected = 200) =>
    write({ action: "rfq", task, rfqId, ...extra }, expected);
  const key = (i) => rfqId + "." + vendors[i].token;
  const portal = async (i) => api("rfq-portal", undefined, 200, key(i));
  const reply = async (i, fields, status = 200) =>
    api(
      "rfq-portal",
      {
        operationId: id(),
        expectedRevision: (await portal(i)).revision,
        ...fields,
      },
      status,
      key(i),
    );
  async function select(i = 0) {
    const result = await reply(i, {
      task: "offer",
      unitCents: 5200,
      leadDays: 7,
      terms: "Inspection included",
      attachment,
    });
    const offerId = result.vendor.offers[0].id;
    await manage("select", { offerId });
    await manage("requestApproval");
    await manage("approveEngineering");
    return manage("approvePurchase");
  }
  const convert = (extra = {}, status = 200) =>
    manage(
      "convert",
      { buyerId, expectedDate: "2030-01-20", ...extra },
      status,
    );
  return {
    ...f,
    api,
    cmd,
    write,
    send,
    issue,
    manage,
    key,
    portal,
    reply,
    select,
    convert,
    vendors,
    opId,
    requestFields,
    buyerId,
  };
}

test("RFQ invitations isolate files, private notes and supplier offers, deduplicate retries and expire independently", async (t) => {
  const f = await setup(t),
    state = await f.issue(),
    q = state.rfqs[0];
  assert.equal(state.orders.length, 0);
  assert.equal(q.stage, "open");
  assert(!JSON.stringify(q).includes("accessHash"));
  assert(!JSON.stringify(q).includes(f.vendors[1].token));
  await f.api("rfq-portal", undefined, 401, f.key(0).slice(1));
  await f.api("rfq?catalog=1", undefined, 401, f.key(1));
  await f.reply(0, { task: "approvePurchase" }, 400);
  const vendorId = f.vendors[0].id;
  await f.manage("private", { vendorId, text: "Private costs", attachment });
  await f.manage("message", { vendorId, text: "Inspect bore." });
  const first = await f.portal(0);
  assert(!JSON.stringify(first).includes("Private"));
  assert(!JSON.stringify(first).includes("Machine House"));
  assert.equal(first.vendor.messages[0].text, "Inspect bore.");
  const bid = {
    task: "offer",
    unitCents: 4200,
    leadDays: 14,
    terms: "Separate freight",
    attachment,
    operationId: id(),
    expectedRevision: first.revision,
  };
  const saved = await f.api("rfq-portal", bid, 200, f.key(0));
  assert.equal(saved.vendor.offers.length, 1);
  assert.equal(
    (await f.api("rfq-portal", bid, 200, f.key(0))).vendor.offers.length,
    1,
  );
  await f.api("rfq-portal", { ...bid, operationId: id() }, 409, f.key(0));
  const second = await f.portal(1);
  assert(!JSON.stringify(second).includes("Separate freight"));
  assert.deepEqual(second.vendor.messages, []);
  const file = saved.vendor.offers[0].files[0];
  const path = "rfq-portal?file=" + file.fileId;
  await f.api(path, undefined, 404, f.key(1));
  const pdf = await f.send(path, undefined, f.key(0));
  assert.equal(pdf.status, 200);
  assert.equal(await pdf.text(), atob(attachment.data));
  const buyer = await f.api("inventory");
  const privateId = buyer.rfqs[0].vendors[0].messages[0].files[0].fileId;
  await f.api("rfq-portal?file=" + privateId, undefined, 404, f.key(0));
  await f.manage("revoke", { vendorId });
  await f.api("rfq-portal", undefined, 401, f.key(0));
  await f.manage("renew", { vendorId, token: f.vendors[0].token }, 409);
  await f.manage("renew", { vendorId, token: token() });
  await f.portal(1);
  f.db.sqlite
    .prepare(
      "UPDATE inventory_routes SET payload=json_set(payload,'$.vendors[1].expiresAt','2000-01-01T00:00:00.000Z') WHERE id=?",
    )
    .run(q.id);
  await f.api("rfq-portal", undefined, 401, f.key(1));
});

test("Revised prices reset approvals and a reissue retains the archived package, conversations and offer versions", async (t) => {
  const f = await setup(t);
  await f.issue({ vendors: [f.vendors[0], f.vendors[0]] }, 400);
  await f.issue({ check: true, checkNotes: "Internal bore report." });
  assert(!JSON.stringify(await f.portal(0)).includes("Internal bore report."));
  await f.manage("approvePurchase", {}, 409);
  await f.select();
  await f.reply(0, { task: "offer", unitCents: 4550, leadDays: 8 });
  const q = (await f.api("inventory")).rfqs[0];
  assert.equal(q.stage, "open");
  assert.equal(q.vendors[0].offers.length, 2);
  await f.convert({}, 409);
  await f.manage("hold", { text: "Review drawing change." });
  await f.reply(0, { task: "offer", unitCents: 4000, leadDays: 0 }, 409);
  const reissued = await f.issue({
    revision: "B",
    vendors: f.vendors.map((v) => ({ ...v, token: token() })),
  });
  const updated = reissued.rfqs[0];
  assert.equal(updated.round, 2);
  assert.equal(updated.packages[0].revision, "A");
  assert.equal(updated.packages[0].check, true);
  assert.equal(updated.packages[0].checkNotes, "Internal bore report.");
  assert.equal(updated.check, false);
  assert.equal(updated.packages[0].vendors[0].offers.length, 2);
  assert.deepEqual(updated.vendors[0].offers, []);
  await f.api("rfq-portal", undefined, 401, f.key(0));
  const fileId = q.vendors[0].offers[0].files[0].fileId;
  assert.equal(
    (await f.send("rfq?rfqId=" + q.id + "&round=1&file=" + fileId)).status,
    200,
  );
});

for (const service of [false, true])
  test(
    (service ? "Outside operation" : "Finished purchase") +
      " uses only the approved vendor and price, orders once, and inspects before posting",
    async (t) => {
      const f = await setup(t);
      const { candidates } = await f.api("rfq?operations=1");
      assert.equal(candidates[0].opId, f.opId);
      await f.issue(
        service
          ? {
              scope: "operation",
              projectId: f.projectId,
              itemId: f.itemId,
              opId: f.opId,
            }
          : undefined,
      );
      await f.select(1);
      const converted = await f.convert({
        unitCents: 1,
        vendorId: f.vendors[0].id,
      });
      const order = converted.orders[0],
        line = order.lines[0];
      assert.equal(order.vendorId, f.vendors[1].id);
      assert.equal(line.unitCents, 5200);
      assert.equal(line.stockId, service ? "" : f.requestFields.stockId);
      assert.equal(order.rfqTerms, "Inspection included");
      assert.equal(order.status, "draft");
      assert.equal(converted.items[0].onHand, 3);
      await f.convert({}, 409);
      await f.write(
        {
          action: "saveOrder",
          order: { ...order, lines: [{ ...line, unitCents: 1 }] },
        },
        409,
      );
      const orderId = order.id,
        lineId = line.id;
      await f.write({ action: "place", orderId });
      const receipt = (fields) => ({
        action: "receive",
        orderId,
        lines: [{ lineId, ...fields }],
      });
      await f.write(receipt({ quantity: 4 }), 409);
      const delivery = await f.write(receipt({ delivered: 4 }));
      assert.equal(delivery.items[0].onHand, 3);
      const inspected = await f.write({
        ...receipt({ quantity: 3, rejected: 1 }),
        note: "One piece out of tolerance.",
      });
      assert.equal(inspected.items[0].onHand, service ? 3 : 6);
      assert.equal(inspected.orders[0].status, "partial");
      assert.equal(inspected.orders[0].lines[0].rejected, 1);
      assert.equal(inspected.rfqs[0].stage, "ordered");
      await f.write(receipt({ quantity: 1 }), 409);
      await f.write(receipt({ delivered: 1 }));
      const body = await f.cmd(receipt({ quantity: 1 }));
      const accepted = await f.api("inventory", body);
      assert.equal(accepted.items[0].onHand, service ? 3 : 7);
      assert.equal(accepted.rfqs[0].stage, "closed");
      const retry = await f.api("inventory", body);
      assert.equal(retry.items[0].onHand, service ? 3 : 7);
      if (service) {
        const item = f.db.sqlite
          .prepare("SELECT fields FROM engine_items WHERE id=?")
          .get(f.itemId);
        assert.equal(
          JSON.parse(item.fields).manufacturing.operations[0].progress.stage,
          "received",
        );
      }
    },
  );

for (const quoteBeforeRelease of [true, false])
  test(
    "Outside operation quoted " +
      (quoteBeforeRelease ? "before" : "after") +
      " release binds the right job without changing setup",
    async (t) => {
      const f = await setup(t);
      const { db, projectId, itemId, opId } = f;
      db.sqlite
        .prepare(
          "UPDATE engine_items SET fields=json_set(fields,'$.manufacturing.workOrders',json('true')) WHERE id=?",
        )
        .run(itemId);
      const occurrenceId = (await f.call("/state")).result.occurrences[0].id;
      if (quoteBeforeRelease)
        await f.issue({ scope: "operation", projectId, itemId, opId });
      const release = await f.write({
        action: "releaseWorkOrder",
        projectId,
        itemId,
        occurrenceId,
        projectRevision: f.revision(),
        quantity: 4,
      });
      const workOrderId = release.workOrderId,
        job = release.workOrders[0],
        step = job.operations[0];
      if (!quoteBeforeRelease)
        await f.issue({
          scope: "operation",
          projectId,
          itemId,
          opId: step.id,
          workOrderId,
        });
      await f.select(1);
      const converted = await f.convert({ workOrderId });
      assert.equal(converted.orders.length, 1);
      const po = converted.orders[0];
      assert.equal(po.lines[0].workOrderId, workOrderId);
      assert.equal(po.lines[0].opId, step.id);
      if (release.orders.length) assert.equal(po.id, release.orders[0].id);
      const issued = await f.write({ action: "place", orderId: po.id });
      assert.equal(
        issued.workOrders[0].operations[0].vendorId,
        f.vendors[1].id,
      );
      const setupOp = (await f.api("rfq?operations=1")).candidates.find(
        (o) => !o.workOrderId,
      );
      assert.equal(setupOp.vendorId, f.vendors[0].id);
    },
  );

test("The first PO release keeps the approved model after its editable source disappears", async (t) => {
  const f = await setup(t);
  const { fileId } = await upload(f, "P101.sldprt", "model-v1", "support", {
    contentType: vendorCopyType,
  });
  const model = await f.call("/items/" + f.itemId + "/cad-models", "POST", {
    fileId,
    revision: "A",
  });
  assert.equal(model.status, 200);
  const files = [{ projectId: f.projectId, fileId }];
  await f.issue({ files, revision: "B" }, 409);
  const q = (await f.issue({ files })).rfqs[0];
  assert.equal(q.files[0].revision, "A");
  assert(q.issuedAt && q.issuedBy);
  const source = f.db.sqlite
    .prepare("SELECT r2_key FROM engine_files WHERE id=?")
    .get(fileId);
  await f.env.PHOTOS.delete(source.r2_key);
  const download = await f.send(
    "rfq-portal?file=" + fileId,
    undefined,
    f.key(0),
  );
  assert.equal(await download.text(), "model-v1");
  await f.select();
  const result = await f.convert();
  const po = result.orders[0];
  assert.equal(po.rfqFiles[0].fileId, fileId);
  assert(!JSON.stringify(result).includes("vendor-orders/"));
  await f.write({ action: "place", orderId: po.id });
  const key = token();
  const path = "vendor-orders?order=" + po.id;
  const issue = {
    action: "issue",
    expectedRevision: "",
    token: key,
    label: "A",
    instructions: q.instructions,
    drawings: [],
    contact: "Sam",
    email: "buyer@example.test",
  };
  await f.api(path, { ...issue, operationId: id(), label: "B" }, 409);
  await f.api(path, { ...issue, operationId: id() });
  assert.equal(
    await (await f.send("vendor-portal?file=" + fileId, undefined, key)).text(),
    "model-v1",
  );
});
test("Changed operation details cannot inherit approvals at conversion or PO placement", async (t) => {
  const f = await setup(t);
  const amend = (title) =>
    f.db.sqlite
      .prepare(
        "UPDATE engine_items SET fields=json_set(fields,'$.manufacturing.operations[0].title',?) WHERE id=?",
      )
      .run(title, f.itemId);
  await f.issue({
    scope: "operation",
    projectId: f.projectId,
    itemId: f.itemId,
    opId: f.opId,
  });
  await f.select();
  amend("Bead blast");
  await f.convert({}, 409);
  amend("Anodize");
  const { orderId } = await f.convert();
  amend("Different finish");
  await f.write({ action: "place", orderId }, 409);
  assert.equal((await f.api("inventory")).orders[0].status, "draft");
});

async function shareOrder(f, service) {
  const source = service
    ? {
        scope: "operation",
        projectId: f.projectId,
        itemId: f.itemId,
        opId: f.opId,
      }
    : {};
  await f.issue(source);
  await f.select(1);
  const { orderId } = await f.convert();
  await f.write({ action: "place", orderId });
  const key = token();
  const opened = await f.api("vendor-orders?order=" + orderId, {
    action: "issue",
    operationId: id(),
    expectedRevision: "",
    token: key,
    label: "A",
    instructions: f.requestFields.instructions,
    drawings: [],
    contact: "Sam",
    email: "vendor@example.test",
  });
  return {
    key,
    source,
    orderId,
    revision: opened.revision,
    cancel: { cancelOrderId: orderId, text: "Revise the finish." },
  };
}
for (const service of [true, false])
  test(
    (service ? "Service" : "Stock") +
      " PO revision stops the original, preserves terms and requires a new approval from the original supplier's bid",
    async (t) => {
      const f = await setup(t);
      const { orderId, key, cancel, source } = await shareOrder(f, service);
      await f.manage("hold", { text: "No confirmation" }, 409);
      const result = await f.manage("hold", cancel);
      assert.equal(result.orders[0].status, "cancelled");
      assert.equal(result.rfqs[0].reorderVendorId, f.vendors[1].id);
      assert.equal(result.rfqs[0].stage, "hold");
      assert.equal(result.items[0].onHand, 3);
      const stopped = await f.api("vendor-portal", undefined, 200, key);
      assert.equal(stopped.cancelled, true);
      await f.api(
        "vendor-portal",
        {
          action: "confirm",
          expectedRevision: stopped.revision,
          operationId: id(),
          shipDate: "2099-01-01",
        },
        410,
        key,
      );
      const next = {
        ...source,
        revision: "B",
        vendors: [{ id: f.vendors[0].id, token: token() }],
      };
      await f.issue(next, 409);
      const oldKey = f.key(1);
      f.vendors[1].token = token();
      next.vendors = [f.vendors[1]];
      await f.issue(
        {
          ...next,
          scope: service ? "finished" : "operation",
          projectId: f.projectId,
          itemId: f.itemId,
          opId: f.opId,
        },
        409,
      );
      const revised = await f.issue(next);
      assert.equal(revised.rfqs[0].packages[0].orderId, orderId);
      await f.api("rfq-portal", undefined, 401, oldKey);
      await f.convert({}, 409);
      await f.select(1);
      const converted = await f.convert();
      assert.equal(converted.orders.length, 2);
      assert.equal(converted.orders[0].rfqRevision, "A");
      assert.equal(converted.orders[1].rfqRevision, "B");
      assert.equal(converted.orders[1].replacesOrderId, orderId);
      assert.equal(converted.orders[1].vendorId, f.vendors[1].id);
      const placed = await f.write({
        action: "place",
        orderId: converted.orderId,
      });
      assert.equal(placed.items[0].onHand, 3);
      const lineId = placed.orders[1].lines[0].id;
      await f.write({
        action: "receive",
        orderId: converted.orderId,
        lines: [{ lineId, delivered: 4 }],
      });
      await f.manage(
        "hold",
        { ...cancel, cancelOrderId: converted.orderId },
        409,
      );
      const received = await f.write({
        action: "receive",
        orderId: converted.orderId,
        lines: [{ lineId, quantity: 4 }],
      });
      assert.equal(received.items[0].onHand, service ? 3 : 7);
      assert.equal(received.rfqs[0].stage, "closed");
    },
  );
test("Shipment after the cancellation preflight wins the SQL gate without partial changes", async (t) => {
  const f = await setup(t);
  const { orderId, key, cancel, revision } = await shareOrder(f, false);
  const confirmed = await f.api(
    "vendor-portal",
    {
      action: "confirm",
      shipDate: "2099-01-01",
      operationId: id(),
      expectedRevision: revision,
    },
    200,
    key,
  );
  const prepare = f.db.prepare.bind(f.db);
  const batch = f.db.batch.bind(f.db);
  let ready = false,
    shipped = false;
  f.db.prepare = (sql) => {
    if (sql.startsWith("INSERT INTO inventory_commands")) ready = true;
    return prepare(sql);
  };
  f.db.batch = async (statements) => {
    if (ready && !shipped) {
      shipped = true;
      await f.api(
        "vendor-portal",
        {
          action: "ship",
          line: 0,
          quantity: 1,
          operationId: id(),
          expectedRevision: confirmed.revision,
        },
        200,
        key,
      );
    }
    return batch(statements);
  };
  await f.manage("hold", cancel, 409);
  assert(shipped);
  await f.manage("hold", cancel, 409);
  await f.write({ action: "cancel", orderId }, 409);
  const unchanged = await f.api("inventory");
  assert.equal(unchanged.rfqs[0].stage, "ordered");
  assert.equal(unchanged.orders[0].status, "ordered");
  assert.equal(unchanged.orders[0].shipping.shipped, 1);
  assert.equal(unchanged.items[0].onHand, 3);
});

test("Signed operations limit both RFQ and PO supplier drawings to the original release, even after an engineering change", async (t) => {
  const f = await setup(t);
  const { projectId, itemId } = f;
  const drawing = async (name) => {
    const bytes = "%PDF-1.4\n% " + name + "\n%%EOF\n";
    const { fileId } = await upload(f, name + ".pdf", bytes, "support", {
      contentType: "application/pdf",
    });
    const res = await f.call("/media", "POST", {
      role: "drawing",
      itemId,
      fileId,
    });
    assert.equal(res.status, 200, JSON.stringify(res.result));
    return { projectId, fileId, bytes };
  };
  f.db.sqlite
    .prepare(
      "UPDATE engine_items SET fields=json_set(fields,'$.manufacturing.workOrders',json('true')) WHERE id=?",
    )
    .run(itemId);
  const a = await drawing("Released");
  const occurrenceId = (await f.call("/state")).result.occurrences[0].id;
  const issued = await f.call("/items/" + itemId + "/releases", "POST", {
    occurrenceId,
    whatChanged: "Approved finish",
    whyChanged: "Initial build",
    fileIds: [],
  });
  assert.equal(issued.status, 200, JSON.stringify(issued.result));
  const { releaseId } = issued.result;
  const { fields } = f.db.sqlite
    .prepare("SELECT fields FROM engine_items WHERE id=?")
    .get(itemId);
  for (const op of JSON.parse(fields).manufacturing.operations) {
    const check = await f.call("/items/" + itemId + "/approvals", "POST", {
      releaseId,
      opId: op.id,
      note: "Ready",
    });
    assert.equal(check.status, 200, JSON.stringify(check.result));
  }
  const job = (
    await f.write({
      action: "releaseWorkOrder",
      projectId,
      itemId,
      occurrenceId,
      projectRevision: f.revision(),
      quantity: 4,
    })
  ).workOrders[0];
  assert.equal(job.releaseId, releaseId);
  const b = await drawing("Draft");
  const scope = {
    scope: "operation",
    projectId,
    itemId,
    workOrderId: job.id,
    opId: job.operations[0].id,
  };
  const list = await f.api("rfq?catalog=1&workOrder=" + job.id);
  assert.deepEqual(
    list.catalog.map((row) => row.fileId),
    [a.fileId],
  );
  await f.issue({ ...scope, files: [b] }, 409);
  await f.issue({ ...scope, files: [a], revision: "B" }, 409);
  // A release event can retain a drawing after it is removed from the draft.
  f.db.sqlite
    .prepare("UPDATE engine_media SET active=0 WHERE file_id=?")
    .run(a.fileId);
  const q = (await f.issue({ ...scope, files: [a] })).rfqs[0];
  await f.select();
  const result = await f.convert({ workOrderId: job.id });
  const orderId = result.orderId;
  const saved = f.db.sqlite
    .prepare(
      "SELECT payload FROM inventory_records WHERE kind='orders' AND id=?",
    )
    .get(orderId).payload;
  const update = f.db.sqlite.prepare(
    "UPDATE inventory_records SET payload=? WHERE kind='orders' AND id=?",
  );
  // Simulate a retained pre-upgrade draft carrying an incorrect digest.
  const bad = JSON.parse(saved);
  bad.rfqFiles[0].sha256 = "0".repeat(64);
  update.run(JSON.stringify(bad), orderId);
  await f.write({ action: "place", orderId }, 409);
  update.run(saved, orderId);
  await f.write({ action: "place", orderId });
  const path = "vendor-orders?order=" + orderId;
  const access = token();
  await f.api(path, {
    operationId: id(),
    action: "issue",
    expectedRevision: "",
    token: access,
    label: "A",
    instructions: q.instructions,
    drawings: [],
    contact: "Alex",
    email: "alex@example.test",
  });
  assert.equal(
    await (
      await f.send("vendor-portal?file=" + a.fileId, undefined, access)
    ).text(),
    a.bytes,
  );
  assert.equal(
    (await f.send("vendor-portal?file=" + b.fileId, undefined, access)).status,
    404,
  );
});
test("grouped request lines save separate drafts without sharing drawings or PartCheck results", async (t) => {
  const f = await setup(t);
  const data = await f.write({
    action: "rfq",
    task: "draft",
    rfq: { ...f.requestFields, check: true, checkNotes: "First line only" },
    draftLines: [{ ...f.requestFields, quantity: 9 }],
  });
  assert.equal(data.rfqs.length, 2);
  assert.deepEqual(data.rfqs.map((q) => q.quantity).sort(), [4, 9]);
  assert.ok(
    data.rfqs.every((q) => q.groupId === data.rfqId && q.stage === "draft"),
  );
  assert.equal(data.rfqs.find((q) => q.quantity === 9).check, false);
});
