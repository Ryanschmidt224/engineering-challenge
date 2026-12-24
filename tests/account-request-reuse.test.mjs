import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";
import { userKey } from "../functions/api/accounts.js";
import { provisionTestAccount } from "./helpers/accounts.mjs";
import { TestD1 } from "./helpers/d1.mjs";
import { TestR2 } from "./helpers/r2.mjs";

const origin = "https://navigation.example.test";

test("the private API guard and handler share one account read per dispatch", async (t) => {
  const bucket = new TestR2();
  const db = new TestD1();
  t.after(() => db.close());
  const env = Object.freeze({
    PHOTOS: bucket,
    WORKSHOP_DB: db,
    admin_password: "synthetic-test-secret",
  });
  const login = await provisionTestAccount(
    new Request(origin + "/api/accounts", {
      method: "POST",
      headers: { origin },
      body: JSON.stringify({
        action: "register",
        email: "owner@example.test",
        password: "synthetic-test-password",
      }),
    }),
    env,
    { role: "admin" },
  );
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const key = userKey((await login.json()).user.id);
  const get = bucket.get.bind(bucket);
  let reads = 0;
  t.mock.method(bucket, "get", (name, options) => {
    if (name === key) reads++;
    return get(name, options);
  });
  const request = (path) =>
    new Request(origin + "/api/" + path, { headers: { cookie } });
  for (const path of [
    "project-engine/settings",
    "project-engine/directory-layout?directory=parts",
    "project-engine/library",
    "inventory",
  ]) {
    reads = 0;
    const response = await worker.fetch(request(path), env, {});
    assert.equal(response.status, 200, path);
    assert.equal(reads, 1, path);
  }

  // Even dispatching the same Request again must pick up a revoked session.
  const reusable = request("project-engine/projects");
  assert.equal((await worker.fetch(reusable, env, {})).status, 200);
  const record = await (await get(key)).json();
  record.sessionVersion = crypto.randomUUID();
  await bucket.put(key, JSON.stringify(record));
  const denied = await worker.fetch(reusable, env, {});
  assert.equal(denied.status, 401);
  assert.equal((await denied.json()).code, "OWNER_REQUIRED");
});
