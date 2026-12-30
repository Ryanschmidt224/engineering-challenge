import test from "node:test";
import assert from "node:assert/strict";
import { canEdit, canOperate } from "../assets/department-access.js";
import {
  checkRouteChange,
  projectAccess,
} from "../functions/api/project-access.js";

const employee = (...departments) => ({
  role: "member",
  teamMember: true,
  departments,
});
test("production queues preserve separate access and a named assignment gives no extra rights", () => {
  const mill = employee("  MILL "),
    assembly = employee("Assembly");
  assert(canEdit(mill, "Machining"));
  assert(!canEdit(mill, "Assembly"));
  assert(canOperate(mill, { department: "Mill" }));
  assert(!canOperate(mill, { department: "Lathe" }));
  assert(!canOperate(assembly, { department: "Mill" }, true));
  assert(canOperate(assembly, {}, true));
  assert(!canOperate(employee(), { assignee: "Tracy" }));
  assert(!canEdit({ departments: ["Sales"] }, "Sales"));
  assert(!canEdit(employee("Management"), "Engineering", "Accounting"));
  const first = { title: "Mill", department: "Mill" },
    last = { title: "Inspect", department: "Inspection" };
  const before = { operations: [first, last] };
  checkRouteChange(
    mill,
    before,
    { operations: [{ ...first, title: "Mill slot" }, last] },
    false,
  );
  for (const operations of [
    [first],
    [last, first],
    [first, { ...last, title: "Change" }],
  ]) {
    assert.throws(() => checkRouteChange(mill, before, { operations }, false), {
      status: 403,
    });
  }
});
test("part commands are checked by operation even when multiple departments use the same record", () => {
  const permit = (departments, suffix, method = "POST", body = {}) =>
    projectAccess(
      { can: (...areas) => canEdit(employee(...departments), ...areas) },
      method,
      new URL(
        "https://shop.test/api/project-engine/projects/fixture/" + suffix,
      ),
      body,
    );
  assert(permit([], "state", "GET"));
  assert(!permit(["Engineering"], "automatic-backups", "GET"));
  assert(!permit(["Engineering"], "import-copy"));
  assert(!permit(["Accounting"], "items/part/revisions"));
  assert(permit(["Assembly"], "items/part/steps"));
  assert(!permit(["Assembly"], "items/part/revisions"));
  assert(
    !permit(["Assembly"], "files/file/admit", "POST", { role: "engineering" }),
  );
  assert(permit(["Engineering"], "items/part/revisions"));
  assert(!permit(["Engineering"], "items/part/manufacturing", "PATCH"));
  assert(
    permit(["Engineering", "Machining"], "items/part/manufacturing", "PATCH"),
  );
  assert(!permit(["Engineering"], "items/part/new-action"));
});
