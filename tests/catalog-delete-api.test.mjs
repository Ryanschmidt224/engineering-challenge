import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers/project-workspace.mjs";
import { provisionTestAccount } from "./helpers/accounts.mjs";
import worker from "../worker.js";
test("catalog permanent deletion enforces account/origin/revision checks and retries an already deleted ID safely", async () => {
  const f = await fixture();
  try {
    const origin = "https://catalog.example.test";
    f.env.admin_password = "synthetic-catalog-signing-key";
    const login = await provisionTestAccount(
      new Request(origin + "/api/accounts", {
        method: "POST",
        headers: { origin },
        body: JSON.stringify({
          action: "register",
          email: "catalog-delete@example.test",
          password: "synthetic-catalog-password",
        }),
      }),
      f.env,
      { role: "admin" },
    );
    const cookie = login.headers.get("set-cookie").split(";")[0];
    const call = (path, method = "GET", data = null, headers = {}) =>
      worker.fetch(
        new Request(origin + path, {
          method,
          headers: {
            origin,
            cookie,
            "content-type": "application/json",
            ...headers,
          },
          ...(data ? { body: JSON.stringify(data) } : {}),
        }),
        f.env,
        {},
      );
    const id = crypto.randomUUID();
    let response = await call("/api/workshop", "POST", {
      entity: "category",
      record: { id, name: "Unused API category", parent_id: null },
      expectedRevision: null,
    });
    assert.equal(response.status, 200);
    response = await call(
      "/api/workshop?" +
        new URLSearchParams({ delete_preview: "category", id }),
    );
    assert.equal(response.status, 200);
    assert.equal((await response.json()).allowed, true);
    const data = {
      action: "delete_unused",
      entity: "category",
      id,
      expectedRevision: 1,
      confirmed: true,
    };
    assert.equal(
      (await call("/api/workshop", "POST", data, { cookie: "" })).status,
      401,
    );
    assert.equal(
      (
        await call("/api/workshop", "POST", data, {
          origin: "https://other.example.test",
        })
      ).status,
      403,
    );
    assert.equal(
      (await call("/api/workshop", "POST", { ...data, expectedRevision: 2 }))
        .status,
      409,
    );
    assert.equal((await call("/api/workshop", "POST", data)).status, 200);
    assert.equal((await call("/api/workshop", "POST", data)).status, 200);
    assert.equal(
      await f.db
        .prepare("SELECT * FROM workshop_categories WHERE id=?")
        .bind(id)
        .first(),
      null,
    );
  } finally {
    f.db.close();
  }
});
