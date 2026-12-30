import { test } from "node:test";
import assert from "node:assert/strict";
import {
  departmentTabs,
  initialDepartment,
} from "../assets/department-model.js";

const features = {
  production: true,
  purchasing: true,
  inventory: true,
  team: true,
};
const user = (departments) => ({
  role: "member",
  teamMember: true,
  personId: "p",
  departments,
});
const tab = (tabs, id) => tabs.find((t) => t.id === id).rows;
const order = (id, operation, assembly) => ({
  id,
  number: "WO-" + id,
  partName: "Fixture",
  partNumber: "PT-1",
  unit: "pcs",
  quantity: 2,
  assembly,
  operations: [
    {
      title: "Mill the nests",
      id: "op-" + id,
      source: "in-house",
      ...operation,
    },
  ],
});

test("a home page preference changes navigation, never action permissions", () => {
  const machinist = user(["Mill"]);
  assert.equal(initialDepartment(machinist), "machining");
  assert.equal(initialDepartment(machinist, "accounting"), "accounting");
  assert.equal(initialDepartment(machinist, "constructor"), "machining");
  assert.equal(initialDepartment(user(["Manufacturing"])), "machining");
  const ledger = {
    invoices: [
      {
        number: "INV-1001",
        id: "b",
        customerOrderId: "order",
        quoteId: "q",
        stage: "draft",
        totalCents: 2100,
      },
    ],
    quotes: [{ customer: "Shop", number: "Q-1", id: "q" }],
  };
  const invoices = (u) =>
    tab(departmentTabs("accounting", ledger, u, features), "invoices")[0];
  assert.equal(invoices(machinist).status, "$21.00");
  assert.equal(invoices(machinist).invoice, undefined);
  assert.deepEqual(invoices(user(["Accounting"])).invoice, {
    action: "issueInvoice",
    invoiceId: "b",
  });
  assert.match(
    invoices(machinist).href,
    /customerOrder=order&orderTab=invoices/,
  );
});
test("work queues expose all records but only claim ready operations in the assigned department", () => {
  const member = user(["Mill"]);
  const state = {
    revision: "current",
    team: {
      people: [{ id: "p", name: "Casey", departments: member.departments }],
      vendors: [],
    },
    workOrders: [
      order("1", { assigneeId: "p" }),
      order("2", { department: "Mill" }),
      order("3", { department: "Lathe" }),
      order("4", { department: "Mill", reviewHold: "Pending review" }),
      order("5", { department: "Assembly" }, {}),
      order("6", { assigneeId: "other" }),
    ],
    customerOrders: [],
  };
  const list = departmentTabs("machining", state, member, features);
  assert.equal(tab(list, "open").length, 5);
  assert.equal(tab(list, "mine").length, 1);
  assert.equal(tab(list, "free").length, 3);
  assert.deepEqual(
    tab(list, "free")
      .filter((r) => r.claim)
      .map((r) => r.claim),
    [{ workOrderId: "2", opId: "op-2", revision: "current" }],
  );
  const assembly = departmentTabs("assembly", state, member, features);
  assert.equal(tab(assembly, "open").length, 1);
  assert.equal(tab(assembly, "free")[0].claim, undefined);
});
test("shipping uses the same reservations for competing customer orders", () => {
  const state = {
    items: [{ id: "x", onHand: 3 }],
    orders: [],
    workOrders: [],
    customerOrders: [1, 2].map((sequence) => ({
      sequence,
      source: "customer",
      id: String(sequence),
      name: "Shop " + sequence,
      stockId: "x",
      quantity: 2,
      fulfilled: 0,
      cancelled: 0,
      unit: "pcs",
    })),
  };
  const tabs = departmentTabs("shipping", state, user(["Shipping"]), features);
  assert.equal(tab(tabs, "ready").length, 1);
  assert.equal(tab(tabs, "waiting")[0].status, "1 pc short");
});
