import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";
import {
  loadDirectory,
  saveDirectory,
} from "../functions/api/team-directory.js";
import { myParts } from "../functions/api/my-parts.js";
import { listsKey } from "../functions/api/part-migration-store.js";
import { siteBackupEntries } from "../functions/api/site-data-backup.js";
import { provisionTestAccount } from "./helpers/accounts.mjs";
import { TestD1 } from "./helpers/d1.mjs";
import { TestR2 } from "./helpers/r2.mjs";

const origin = "https://parts.example.test";
const endpoint = origin + "/api/project-engine/my-parts";
const headers = { origin, "content-type": "application/json" };

async function signIn(env, name, role = "admin") {
  const response = await provisionTestAccount(
    new Request(origin + "/api/accounts", {
      method: "POST",
      headers,
      body: JSON.stringify({
        action: "register",
        email: name + "@parts.example.test",
        password: "example-parts-test",
      }),
    }),
    env,
    { role },
  );
  return response.headers.get("set-cookie").split(";")[0];
}

test("personal order belongs to the active account across devices and never changes team or inventory data", async (t) => {
  const env = { PHOTOS: new TestR2(), admin_password: "example-lists-test" };
  const owner = await signIn(env, "first"),
    other = await signIn(env, "second"),
    member = await signIn(env, "tasks", "member");
  async function call(cookie, body, status = 200, overrides = {}, search = "") {
    const response = await worker.fetch(
      new Request(endpoint + search, {
        method: body === undefined ? "GET" : "PUT",
        headers: { ...headers, cookie, ...overrides },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
      env,
    );
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data).slice(0, 240));
    assert.match(response.headers.get("cache-control"), /no-store/);
    return data;
  }
  const initial = await call(owner);
  assert.deepEqual(initial, {
    account: initial.account,
    revision: null,
    parts: [],
    collections: [],
  });
  const key = listsKey(initial.account);
  const group = { id: "a", name: "A", description: "", partIds: ["part1"] };
  const organization = {
    pinned: ["part2", "part1"],
    commonStock: ["stock3"],
    collections: [group, { ...group, id: "b", name: "B", pinned: true }],
  };
  await env.PHOTOS.put(key, JSON.stringify(organization));
  const seeded = await call(owner);
  assert.deepEqual(seeded, {
    ...initial,
    parts: ["part2", "part1"],
    collections: ["b"],
  });
  const unrelated = await call(other);
  assert.notEqual(unrelated.account, initial.account);
  assert.deepEqual(unrelated.parts, []);
  assert.deepEqual(unrelated.collections, []);
  for (const cookie of ["", member]) {
    await call(cookie, undefined, 401);
    await call(cookie, initial, 401);
  }
  await call(owner, initial, 403, { origin: "https://other.example.test" });
  await call(other, undefined, 400, {}, "?account=" + initial.account);
  await call(other, initial, 409);
  const saved = await call(owner, {
    ...seeded,
    parts: ["part1", "part2"],
    collections: ["b", "a"],
  });
  assert.ok(saved.revision);
  assert.deepEqual(await call(owner), saved);
  assert.deepEqual(await call(other), unrelated);
  await call(owner, seeded, 409);
  // Deliberately empty is different from the old owner never making a choice.
  const empty = await call(owner, { ...saved, parts: [], collections: [] });
  await call(owner, saved, 409);
  assert.deepEqual(await call(owner), empty);
  assert.deepEqual(await (await env.PHOTOS.get(key)).json(), organization);
  const personal = "directory-layouts/" + initial.account + "/my-parts.json";
  assert.deepEqual(await (await env.PHOTOS.get(personal)).json(), {
    parts: [],
    collections: [],
  });

  env.WORKSHOP_DB = new TestD1();
  t.after(() => env.WORKSHOP_DB.close());
  for (const automatic of [false, true]) {
    const objects = [];
    for await (const entry of siteBackupEntries(env, new Date(), {
      automatic,
    })) {
      if (entry.type === "object") objects.push(entry.key);
    }
    assert.ok(objects.includes(personal));
  }
});

test("a numbered catalog reference retains the earliest position in My parts", async (t) => {
  const db = new TestD1();
  t.after(() => db.close());
  const env = { PHOTOS: new TestR2(), WORKSHOP_DB: db };
  db.sqlite.exec(`
    CREATE TABLE engine_selections(project_id TEXT, id TEXT, product_id TEXT);
    CREATE TABLE engine_part_keys(project_id TEXT, item_id TEXT, owner_id TEXT, part_id TEXT);
    CREATE TABLE engine_project_deletions(project_id TEXT);
    INSERT INTO engine_selections VALUES ('assembly','line','tool'),('other','second','tool');
    INSERT INTO engine_part_keys VALUES ('assembly','line','me','P23'),('other','second','other-user','P44');
  `);
  const original = {
    account: "me",
    revision: null,
    parts: ["catalog:tool", "P12", "P23"],
    collections: ["fixture"],
  };
  const saved = await myParts(
    new Request(endpoint, {
      method: "PUT",
      headers,
      body: JSON.stringify(original),
    }),
    env,
    "me",
  );
  assert.equal(saved.status, 200);
  const current = await myParts(new Request(endpoint), env, "me");
  const lists = await current.json();
  assert.deepEqual(lists.parts, ["P23", "P12"]);
  assert.deepEqual(lists.collections, ["fixture"]);
});

test("only distinct ordered references and a valid revision are accepted", async () => {
  const env = { PHOTOS: new TestR2() };
  const account = "test-owner";
  async function send(body, status, type = "application/json") {
    const response = await myParts(
      new Request(endpoint, {
        method: "PUT",
        headers: { "content-type": type },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
      env,
      account,
    );
    assert.equal(response.status, status);
  }
  const base = { account, revision: null, parts: [], collections: [] };
  await send(base, 415, "text/plain");
  await send("{", 400);
  await send("x".repeat(2 * 1024 * 1024 + 1), 413);
  for (const invalid of [
    { revision: "*" },
    { parts: ["a", "a"] },
    { parts: [""] },
    { parts: [{ name: "part" }] },
    { parts: Array.from({ length: 30001 }, (_, i) => "p" + i) },
    { collections: ["dup", "dup"] },
    { collections: ["group/a"] },
    { collections: Array.from({ length: 1001 }, (_, i) => "c" + i) },
    { pinned: ["unexpected"] },
  ])
    await send({ ...base, ...invalid }, 400);
  assert.equal(env.PHOTOS.objects.size, 0);
  await send({ ...base, parts: ["catalog:tool", "project/item"] }, 200);
  const snapshot = await myParts(new Request(endpoint), env, account);
  assert.deepEqual((await snapshot.json()).parts, [
    "catalog:tool",
    "project/item",
  ]);
});

test("List profiles stay in the owner's directory when Team is hidden, with separate lists and no sign-in or assignment changes", async (t) => {
  const env = {
    PHOTOS: new TestR2(),
    WORKSHOP_DB: new TestD1(),
    admin_password: "example-owner-lists-test",
  };
  t.after(() => env.WORKSHOP_DB.close());
  const first = await signIn(env, "profile-first");
  const second = await signIn(env, "profile-second");
  const member = await signIn(env, "profile-member", "member");
  const get = (id) => "?profile=" + encodeURIComponent(id);
  async function call(cookie, query = "", body, status = 200) {
    const response = await worker.fetch(
      new Request(endpoint + query, {
        method: body === undefined ? "GET" : "PUT",
        headers: { ...headers, cookie },
        body: JSON.stringify(body),
      }),
      env,
    );
    const reply = await response.json();
    assert.equal(response.status, status, JSON.stringify(reply).slice(0, 160));
    assert.match(response.headers.get("cache-control"), /no-store/);
    return reply;
  }
  const { account } = await call(first);
  const directory = await loadDirectory(env, account);
  const [owner, person, former] = directory.data.people;
  person.credentials = {
    email: "member@parts.example.test",
    private: "Should not be exposed",
  };
  person.aliases = ["Private alias"];
  former.archived = true;
  former.transferredTo = person.id;
  directory.data.vendors = [{ id: crypto.randomUUID(), name: "Supplier" }];
  await saveDirectory(env, directory);
  const stamp = (await env.PHOTOS.get(directory.key)).etag;
  await env.PHOTOS.put(
    listsKey(account),
    JSON.stringify({
      pinned: ["P23"],
      commonStock: [],
      collections: [
        {
          id: "fixtures",
          name: "Fixtures",
          description: "",
          partIds: ["P23"],
          pinned: true,
        },
      ],
    }),
  );
  const ownerLists = await call(first, get("owner"));
  const profiles = [
    { id: "owner", name: owner.name },
    { id: person.id, name: person.name },
  ];
  assert.deepEqual(ownerLists, {
    account,
    profile: "owner",
    profiles,
    parts: ["P23"],
    collections: ["fixtures"],
    revision: null,
  });
  const ordinary = await call(first);
  const byOwner = await call(first, get("owner"), {
    ...ordinary,
    parts: ["P41"],
    profile: "owner",
  });
  assert.deepEqual(await call(first), {
    ...ordinary,
    parts: ["P41"],
    revision: byOwner.revision,
  });
  await call(first, "", ordinary, 409);
  const fresh = await call(first, get(person.id));
  const initial = {
    account,
    profile: person.id,
    revision: null,
    parts: [],
    collections: [],
  };
  assert.deepEqual(fresh, { ...initial, profiles });
  const write = {
    ...initial,
    parts: ["P11", "P12"],
    collections: ["tools", "fixtures"],
  };
  const saved = await call(first, get(person.id), write);
  assert.ok(saved.revision);
  assert.deepEqual(await call(first, get(person.id)), saved);
  assert.deepEqual(await call(first, get("owner")), byOwner);
  assert.equal((await env.PHOTOS.get(directory.key)).etag, stamp);

  await call(first, get(person.id), write, 409);
  await call(first, get(person.id), ordinary, 409);
  await call(first, get("owner"), write, 409);
  await call(first, "", write, 400);
  await call(first, get("owner") + "&profile=" + person.id, undefined, 400);
  await call(first, get("owner") + "&account=" + account, undefined, 400);
  await call(first, get(""), undefined, 400);
  for (const profile of [
    owner.id,
    former.id,
    directory.data.vendors[0].id,
    crypto.randomUUID(),
    "../owner",
  ]) {
    await call(first, get(profile), undefined, 404);
    await call(first, get(profile), { ...write, profile }, 404);
  }
  for (const extra of [
    { profiles },
    { ownerPersonId: person.id },
    { transferredTo: owner.id },
    { role: "admin" },
    { accountId: account },
  ]) {
    await call(
      first,
      get(person.id),
      { ...write, revision: saved.revision, ...extra },
      400,
    );
  }
  await call(second, get(person.id), undefined, 404);
  await call(second, get(person.id), write, 409);
  await call(
    second,
    get(person.id),
    { ...write, account: (await call(second)).account },
    404,
  );
  await call(member, get("owner"), undefined, 401);
  await call(member, get(person.id), write, 401);
  assert.equal((await env.PHOTOS.get(directory.key)).etag, stamp);

  const changed = await loadDirectory(env, account);
  changed.data.people[1].name = "Renamed";
  await saveDirectory(env, changed);
  assert.deepEqual(await call(first, get(person.id)), {
    ...saved,
    profiles: [profiles[0], { id: person.id, name: "Renamed" }],
  });
  const archived = await loadDirectory(env, account);
  archived.data.people[1].archived = true;
  await saveDirectory(env, archived);
  await call(first, get(person.id), undefined, 404);
  await call(
    first,
    get(person.id),
    { ...write, revision: saved.revision },
    404,
  );
  assert.deepEqual((await call(first, get("owner"))).profiles, [profiles[0]]);
  const path =
    "directory-layouts/" + account + "/my-parts/" + person.id + ".json";
  const stored = await env.PHOTOS.get(path);
  assert.deepEqual(await stored.json(), {
    parts: write.parts,
    collections: write.collections,
  });
  assert.equal(stored.etag, saved.revision);
  const detached = await loadDirectory(env, account);
  detached.data.ownerPersonId = null;
  await saveDirectory(env, detached);
  const fallback = await call(first, get("owner"));
  assert.deepEqual(fallback.profiles, [
    { id: "owner", name: "Owner" },
    { id: owner.id, name: owner.name },
  ]);
  assert.equal(fallback.revision, byOwner.revision);
  for (const automatic of [false, true]) {
    const keys = [];
    for await (const entry of siteBackupEntries(env, new Date(), { automatic }))
      if (entry.type === "object") keys.push(entry.key);
    assert.ok(keys.includes(path));
  }
});
