import test from "node:test";
import assert from "node:assert/strict";
import worker from "../scripts/recovery/worker.js";
import app from "../worker.js";
import { provisionTestAccount } from "./helpers/accounts.mjs";
import { TestD1 } from "./helpers/d1.mjs";
import { TestR2 } from "./helpers/r2.mjs";
test("restored owner check uses normal password/session and original project ownership; expires and never exposes source", async () => {
  const db = new TestD1();
  const env = {
    TARGET_NAME: "bs-recovery-123-1",
    RPC_KEY: "synthetic-rpc",
    admin_password: "synthetic-signing-secret",
    WORKSHOP_DB: db,
    PHOTOS: new TestR2(),
    OWNER_CHECK_UNTIL: String(Date.now() + 600000),
  };
  const origin = "https://restore.example.test";
  const request = (path, method = "GET", body, cookie) =>
    new Request(origin + path, {
      method,
      headers: {
        origin,
        ...(cookie ? { cookie } : {}),
        "content-type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  try {
    assert.equal(
      (
        await worker.fetch(request("/owner-check"), {
          ...env,
          SOURCE_READONLY: {},
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await worker.fetch(request("/owner-check"), {
          ...env,
          OWNER_CHECK_UNTIL: "0",
        })
      ).status,
      404,
    );
    assert.equal(
      (await worker.fetch(request("/owner-check"), env)).status,
      200,
    );
    assert.equal(
      (await worker.fetch(request("/owner-check/verify", "POST"), env)).status,
      401,
    );
    const email = "original-owner@example.test",
      password = "synthetic-restored-password";
    const provision = await provisionTestAccount(
      request("/api/accounts", "POST", { action: "register", email, password }),
      env,
      { role: "admin" },
    );
    const cookie = provision.headers.get("set-cookie").split(";")[0];
    let response = await app.fetch(
      request(
        "/api/project-engine/projects/" + crypto.randomUUID(),
        "POST",
        {
          name: "Restored fixture",
          expectedRevision: null,
          operationId: crypto.randomUUID(),
        },
        cookie,
      ),
      env,
      {},
    );
    assert.equal(response.status, 200);
    assert.equal(
      (
        await worker.fetch(
          request("/api/accounts", "POST", {
            action: "login",
            email,
            password: "incorrect-password",
          }),
          env,
        )
      ).status,
      401,
    );
    response = await worker.fetch(
      request("/api/accounts", "POST", { action: "login", email, password }),
      env,
    );
    assert.equal(response.status, 200);
    const restoredCookie = response.headers.get("set-cookie").split(";")[0];
    response = await worker.fetch(
      request("/owner-check/verify", "POST", null, restoredCookie),
      env,
    );
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).projectNames, [
      "Restored fixture",
    ]);
    const receipt = JSON.parse(
      await (await env.PHOTOS.get("__recovery-owner-verified.json")).text(),
    );
    assert.equal(receipt.passed, true);
    assert.equal(receipt.projectStates, 1);
    assert.equal(receipt.originalOwnerPasswordTested, true);
    assert.equal(JSON.stringify(receipt).includes(email), false);
    assert.equal(JSON.stringify(receipt).includes(password), false);
    assert.equal(
      (await worker.fetch(request("/restore", "POST", {}), env)).status,
      404,
    );
    const crossOrigin = new Request(origin + "/owner-check/verify", {
      method: "POST",
      headers: { origin: "https://other.example.test", cookie: restoredCookie },
    });
    assert.equal((await worker.fetch(crossOrigin, env)).status, 403);
  } finally {
    db.close();
  }
});
