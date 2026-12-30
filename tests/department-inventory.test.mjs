import assert from "node:assert/strict";
import test from "node:test";
import worker from "../worker.js";
import { fixture, origin, dueDate } from "./helpers/sales.mjs";
import {
  requireInventoryTarget,
  requireTransaction,
} from "../functions/api/inventory-access.js";

test("an invitee sees the entire order and can perform only their department's part of the sale", async (t) => {
  const { api, stockId, env, call, pack, draft, approve, ownerId } =
    await fixture(t);
  const team = await call("/api/team");
  const id = team.people[1].id;
  const email = "worker@dept.test",
    password = "temporary-employee-pass";
  const { inviteUrl } = await call("/api/team", {
    action: "invite",
    id,
    email,
    expectedRevision: team.revision,
  });
  await call("/api/team/activate", {
    token: new URL(inviteUrl).hash.slice(8),
    password,
  });
  const login = await worker.fetch(
    new Request(origin + "/api/accounts", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ action: "login", email, password }),
    }),
    env,
  );
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const assign = async (...departments) =>
    call("/api/team", {
      action: "departments",
      id,
      departments,
      expectedRevision: (await call("/api/team")).revision,
    });
  const command = (body, status = 200) => api(pack(body), status, cookie);
  const { quoteId } = await draft({ quantity: 3 });
  const q = (await approve(quoteId)).quotes[0];
  const view = await api(null, 200, cookie);
  assert.equal(view.access.personId, id);
  assert.notEqual(view.account, ownerId);
  assert.equal(view.quotes[0].totalCents, q.totalCents);
  const conversion = {
    action: "convertQuote",
    quoteId,
    dueDate,
    reviewedReady: q.ready,
    reviewedStock: 3,
  };
  await command({ ...conversion, admin: true, departments: ["Sales"] }, 403);
  await assign("Sales");
  const { customerOrderId } = await command(conversion);
  await command(
    { action: "adjust", itemId: stockId, delta: 1, reason: "Incorrect count" },
    403,
  );
  const ship = { action: "fulfillCustomerOrder", customerOrderId, quantity: 3 };
  await command(ship, 403);
  // The same session must see current grants and the actual source of the
  // saved order. An internal issue and a shipment share the action name.
  await assign("Manufacturing");
  await command({ ...ship, source: "internal" }, 403);
  await assign("Shipping");
  const { invoiceId } = await command(ship);
  const issue = { action: "issueInvoice", invoiceId };
  await command(issue, 403);
  await assign("Accounting");
  await command(issue);
  const pay = { action: "payInvoice", invoiceId };
  await assign();
  await command(pay, 403);
  await assign("Accounting", "Sales");
  await command(pay);
  await assign();
  const summary = await api(null, 200, cookie, "?view=departments");
  assert.equal(summary.invoices[0].stage, "paid");
  assert.equal(summary.items[0].onHand, 0);
  assert.equal(summary.customerOrders[0].fulfilled, 3);
  assert.deepEqual(summary.movements, []);
});

test("work order and RFQ permissions account for the saved operation and approval step", () => {
  const id = "person";
  const member = (department) => ({
    personId: id,
    directory: { people: [{ id, departments: [department] }] },
  });
  const state = {
    workOrders: [
      {
        id: "machine",
        operations: [
          { id: "a", department: "Mill" },
          { id: "b", department: "Inspection" },
        ],
      },
      { id: "assemble", assembly: {}, operations: [{ id: "c" }] },
    ],
  };
  const change = (department, action, workOrderId, opId, fields = {}) => {
    const identity = member(department);
    const command = { action, workOrderId, opId, ...fields };
    requireTransaction(identity, command);
    requireInventoryTarget(identity, command, state);
  };
  change("Assembly", "advanceWorkOrder", "assemble", "c");
  change("Inspection", "advanceWorkOrder", "machine", "b");
  change("Machining", "editWorkOrder", "machine", "a");
  assert.throws(() => change("Machining", "cancelWorkOrder", "assemble"), {
    status: 403,
  });
  assert.throws(() => change("Assembly", "advanceWorkOrder", "machine", "a"), {
    status: 403,
  });
  assert.throws(() => change("Inspection", "editWorkOrder", "machine", "b"), {
    status: 403,
  });
  assert.throws(
    () => change("Machining", "editWorkOrder", "machine", "a", { process: {} }),
    { status: 403 },
  );
  const approve = { action: "rfq", task: "approveEngineering" };
  requireTransaction(member("Engineering"), approve);
  assert.throws(
    () =>
      requireTransaction(member("Engineering"), {
        action: "rfq",
        task: "convert",
      }),
    { status: 403 },
  );
  assert.throws(() => requireTransaction(member("Purchasing"), approve), {
    status: 403,
  });
  assert.throws(
    () => requireTransaction(member("Accounting"), { action: "unknown" }),
    { status: 403 },
  );
});
