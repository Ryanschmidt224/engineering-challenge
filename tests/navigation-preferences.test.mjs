import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";
import { initializeProjectEngine } from "../functions/api/project-engine-migrations.js";
import { pages } from "../assets/navigation-pages.js";
import { provisionTestAccount } from "./helpers/accounts.mjs";
import { TestD1 } from "./helpers/d1.mjs";
import { TestR2 } from "./helpers/r2.mjs";

const origin = "https://navigation.example.test";
const endpoint = "/api/project-engine/directory-layout?directory=navigation";

async function fixture(t) {
  const env = {
    admin_password: "disposable-navigation-test",
    PHOTOS: new TestR2(),
    WORKSHOP_DB: new TestD1(),
  };
  t.after(() => env.WORKSHOP_DB.close());
  await initializeProjectEngine(env.WORKSHOP_DB);
  async function owner(name) {
    const signed = await provisionTestAccount(
      new Request(origin + "/api/accounts", {
        method: "POST",
        headers: { origin },
        body: JSON.stringify({
          action: "register",
          email: name + "@example.test",
          password: "disposable-owner-password",
        }),
      }),
      env,
      { role: "admin" },
    );
    return signed.headers.get("set-cookie").split(";")[0];
  }
  const cookie = await owner("primary");
  const call = (path, body, headers) =>
    worker.fetch(
      new Request(origin + path, {
        method: body ? "PUT" : "GET",
        headers: {
          origin,
          cookie,
          "content-type": "application/json",
          ...headers,
        },
        body: body && JSON.stringify(body),
      }),
      env,
    );
  const get = async (headers) =>
    (await call(endpoint, undefined, headers)).json();
  const put = (layout, expectedRevision = null, headers) =>
    call(endpoint, { layout, expectedRevision }, headers);
  async function home(expected, headers) {
    const response = await call("/", undefined, headers);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), origin + expected);
    assert.match(response.headers.get("cache-control"), /no-store/);
  }
  return { env, owner, cookie, call, get, put, home };
}

test("ordered navigation is account scoped and accepts only known page IDs", async (t) => {
  const { owner, call, get, put, home } = await fixture(t);
  const initial = await get();
  assert.equal(initial.user.id, initial.account);
  assert.equal(initial.user.role, "admin");
  assert.equal(initial.layout, null);
  const layout = {
    pins: ["manufacturing", "items", "quotes"],
    home: "manufacturing",
  };
  assert.equal((await call(endpoint, undefined, { cookie: "" })).status, 401);
  assert.equal(
    (await put(layout, null, { origin: "https://other.test" })).status,
    403,
  );
  for (const bad of [
    { ...layout, home: "https://other.test" },
    { ...layout, home: "/items.html?partId=123" },
    { ...layout, pins: ["items", "items"] },
    { ...layout, pins: ["unknown"] },
    { ...layout, pins: "items" },
    { ...layout, query: "private entry" },
    { pins: [] },
  ])
    assert.equal((await put(bad)).status, 400);
  const saved = await (await put(layout)).json();
  assert.deepEqual(saved.layout, layout);
  assert.deepEqual(await get(), saved);
  await home("/inventory.html#manufacturing");
  const other = { cookie: await owner("secondary") };
  assert.equal((await get(other)).layout, null);
  assert.equal(
    (await put(layout, null, { ...other, "x-layout-account": initial.account }))
      .status,
    409,
  );
  await home("/inventory.html#quotes", other);
  const cleared = { pins: [], home: null };
  assert.equal((await put(cleared, null)).status, 409);
  assert.equal((await put(cleared, saved.revision)).status, 200);
  const reset = await get();
  assert.deepEqual(reset.layout, cleared);
  await home("/inventory.html#quotes");
  assert.equal(
    (await put({ ...cleared, home: "order-overview" }, reset.revision)).status,
    200,
  );
  await home("/inventory.html#order-overview");
});

test("saved homes respect feature pauses, prior department homes and explicit resets", async (t) => {
  const { cookie, env, get, put, home } = await fixture(t);
  const { account } = await get();
  const legacy = { cookie: cookie + "; bs-department-" + account + "=1" };
  await home("/departments.html", legacy);
  const layout = { pins: null, home: "department-accounting" };
  const saved = await (await put(layout)).json();
  await home("/departments.html?department=accounting");
  const toggle = (showInventory) =>
    env.WORKSHOP_DB.prepare(
      "UPDATE website_settings SET value=json_patch(value,?) WHERE id='global'",
    )
      .bind(JSON.stringify({ showInventory }))
      .run();
  await toggle(false);
  await home("/items.html");
  assert.deepEqual((await get()).layout, layout);
  await toggle(true);
  await home("/departments.html?department=accounting");
  await put({ pins: null, home: null }, saved.revision);
  await home("/inventory.html#quotes", legacy);
});

test("every pinnable page resolves to a unique, internal destination", () => {
  assert.equal(new Set(pages.map(({ id }) => id)).size, pages.length);
  for (const page of pages) {
    const href = new URL(page.href, origin);
    assert.equal(href.origin, origin);
    assert(
      !["/", "/index.html", "/project-signin.html"].includes(href.pathname),
    );
  }
});
