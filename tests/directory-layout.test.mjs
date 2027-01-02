import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";
import { itemColumns } from "../assets/item-directory.js";
import { projectFields } from "../assets/project-columns.js";
import { TestR2 } from "./helpers/r2.mjs";
import { provisionTestAccount } from "./helpers/accounts.mjs";

const origin = "https://layout.example.test";
const endpoint = origin + "/api/project-engine/directory-layout?directory=";
const projectKeys = projectFields.map(([key]) => key);
const partKeys = itemColumns.map(([key]) => key);
const layout = {
  view: "list",
  grouped: true,
  preview: false,
  width: 32,
  thumbnails: true,
  columns: {
    visible: ["category", "project_number", "name"],
    order: [...projectKeys].reverse(),
    ownerCaption: false,
    widths: { category: 103, name: 275, owner_name: 120 },
  },
};

async function fixture() {
  const env = {
    PHOTOS: new TestR2(),
    admin_password: "synthetic-layout-fixture",
  };
  async function signIn(user, role = "admin") {
    const res = await provisionTestAccount(
      new Request(origin + "/api/accounts", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({
          action: "register",
          email: user + "@layout.test",
          password: "synthetic-layout-test",
        }),
      }),
      env,
      { role },
    );
    return res.headers.get("set-cookie").split(";")[0];
  }
  const owner = await signIn("owner");
  function call(
    directory = "projects",
    body,
    headers,
    method = body === undefined ? "GET" : "PUT",
  ) {
    return worker.fetch(
      new Request(endpoint + directory, {
        method,
        headers: {
          origin,
          cookie: owner,
          "content-type": "application/json",
          ...headers,
        },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
      env,
    );
  }
  return { call, signIn };
}

async function read(response, status = 200) {
  assert.equal(response.status, status);
  assert.match(response.headers.get("cache-control"), /no-store/);
  return response.json();
}

test("directory layouts belong to the authenticated account and directory", async () => {
  const { call, signIn } = await fixture();
  const other = { cookie: await signIn("other") };
  const member = { cookie: await signIn("member", "member") };
  const initial = await read(await call());
  assert.ok(initial.account);
  assert.equal(initial.layout, null);
  assert.equal(initial.revision, null);
  const body = { layout, expectedRevision: null };
  for (const headers of [{ cookie: "" }, member]) {
    assert.equal((await call("projects", undefined, headers)).status, 401);
    assert.equal((await call("projects", body, headers)).status, 401);
  }
  assert.equal(
    (await call("projects", body, { origin: "https://other.test" })).status,
    403,
  );
  assert.equal((await call("projects", body, { origin: "" })).status, 403);
  assert.equal((await call("projects", body, {}, "POST")).status, 405);
  const loaded = { "x-layout-account": initial.account };
  const saved = await read(await call("projects", body, loaded));
  assert.deepEqual(saved.layout, layout);
  assert.ok(saved.revision);
  assert.equal(saved.account, initial.account);
  assert.deepEqual(await read(await call()), saved);
  const separate = await read(await call("projects", undefined, other));
  assert.notEqual(separate.account, initial.account);
  assert.equal(separate.layout, null);
  assert.deepEqual(
    await read(await call("projects", body, { ...other, ...loaded }), 409),
    separate,
  );
  assert.deepEqual(
    await read(await call("projects", undefined, other)),
    separate,
  );
  await read(
    await call("projects", { ...body, layout: { view: "tiles" } }, other),
  );
  assert.deepEqual(await read(await call("parts")), initial);
  const parts = {
    columns: { visible: partKeys, widths: { number: 68, mpn: 1600 } },
  };
  await read(await call("parts", { layout: parts, expectedRevision: null }));
  const dev = {
    columns: { visible: ["name", "material"], widths: { material: 158 } },
  };
  await read(
    await call("development", { layout: dev, expectedRevision: null }),
  );
  assert.deepEqual((await read(await call("development"))).layout, dev);
  assert.deepEqual((await read(await call("parts"))).layout, parts);
  assert.deepEqual(await read(await call()), saved);
});

test("stale saves return the current layout without overwriting it", async () => {
  const { call } = await fixture();
  const put = (view, expectedRevision = null) =>
    call("projects", { layout: { ...layout, view }, expectedRevision });
  const first = await read(await put("list"));
  assert.deepEqual(await read(await put("tiles"), 409), first);
  const second = await read(await put("tiles", first.revision));
  assert.notEqual(second.revision, first.revision);
  assert.equal(second.layout.view, "tiles");
  assert.deepEqual(
    await read(await put("details", first.revision), 409),
    second,
  );
  assert.deepEqual(await read(await call()), second);
});

test("only bounded presentation settings and valid directory columns are accepted", async () => {
  const { call } = await fixture();
  const body = { layout, expectedRevision: null };
  for (const directory of [
    "unknown",
    "projects&directory=parts",
    "parts&account=other",
  ])
    assert.equal((await call(directory, body)).status, 400);
  for (const value of [
    "{",
    null,
    { layout },
    { ...body, account: "other" },
    { ...body, expectedRevision: "*" },
    ...[
      { search: "text" },
      { selected: "record" },
      { owner: "person" },
      { width: 46 },
      { width: 22 },
      { width: 25.5 },
      { view: "invalid" },
      { grouped: "true" },
      { preview: 0 },
      { thumbnails: null },
    ].map((extra) => ({ ...body, layout: { ...layout, ...extra } })),
    ...[
      { visible: ["category"] },
      { visible: ["name", "mfg"] },
      { order: ["name", "name"] },
      { order: ["name", "other"] },
      { visible: ["name", "name"] },
      { widths: { name: 1601 } },
      { widths: { name: 0 } },
      { widths: { mfg: 105 } },
      { ownerCaption: "text" },
    ].map((extra) => ({
      ...body,
      layout: { columns: { ...layout.columns, ...extra } },
    })),
  ])
    assert.equal(
      (await call("projects", value)).status,
      400,
      JSON.stringify(value),
    );
  assert.equal((await call("parts", body)).status, 400);
  assert.equal(
    (await call("projects", body, { "content-type": "text/plain" })).status,
    415,
  );
  assert.equal((await call("projects", " ".repeat(4097))).status, 413);
  assert.equal((await read(await call())).layout, null);
});
