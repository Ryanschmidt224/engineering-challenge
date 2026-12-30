import assert from "node:assert/strict";
import worker from "../worker.js";
import test from "node:test";
import {
  accountUser,
  handleAccounts,
  userKey,
} from "../functions/api/accounts.js";
import {
  handleTeam,
  readDirectory,
  taskIdentity,
} from "../functions/api/team.js";
import { provisionTestAccount } from "./helpers/accounts.mjs";
import { partOrganization } from "../functions/api/part-organization.js";
import { TestR2 } from "./helpers/r2.mjs";

const origin = "https://team.example.test";
const password = "synthetic-team-password";
const memberEmail = "wes@example.test";
const fixture = () => ({
  PHOTOS: new TestR2(),
  admin_password: "test-only-team-signing-key",
});

function request(path, cookie = "", body, source = origin) {
  return new Request(origin + "/api/" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { cookie, origin: source, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function session(response) {
  assert.ok(response.ok);
  const cookie = response.headers.get("set-cookie").split(";")[0];
  const { user } = await response.json();
  return { cookie, user, req: request("team", cookie) };
}

async function owner(env, email = "owner@example.test", role = "admin") {
  return session(
    await provisionTestAccount(
      request("accounts", "", { action: "register", email, password }),
      env,
      { role },
    ),
  );
}

const login = (env, email = memberEmail, pass = password) =>
  handleAccounts(
    request("accounts", "", { action: "login", email, password: pass }),
    env,
  );
const edit = (env, who, directory, action, args) =>
  handleTeam(
    request("team", who.cookie, {
      expectedRevision: directory.revision,
      action,
      kind: "people",
      ...args,
    }),
    env,
  );
const activate = (env, token, pass = password, source = origin) =>
  handleTeam(
    request("team/activate", "", { token, password: pass }, source),
    env,
  );
async function ok(response) {
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const body = await response.json();
  assert.doesNotMatch(
    JSON.stringify(body),
    /passwordHash|sessionVersion|credentials|digest|salt/,
  );
  return body;
}
const directory = async (env, who) => ok(await handleTeam(who.req, env));
const update = async (...args) => ok(await edit(...args));

async function invite(env, admin, email = memberEmail) {
  const team = await directory(env, admin);
  const id = team.people[1].id;
  const data = await update(env, admin, team, "invite", { id, email });
  const link = new URL(data.inviteUrl);
  assert.equal(link.origin, origin);
  assert.equal(link.pathname, "/tasks.html");
  assert.equal(link.search, "");
  assert.match(link.hash, /^#invite=.+/);
  return { id, data, token: link.hash.slice(8) };
}

test("default owner and directory are stable, private per owner, and never written on read", async () => {
  const env = fixture(),
    admin = await owner(env),
    other = await owner(env, "other@example.test");
  const before = [...env.PHOTOS.objects.entries()];
  const first = await directory(env, admin);
  assert.deepEqual(
    first.people.map((p) => p.name),
    ["Ryan", "Wes", "Wyatt"],
  );
  assert.equal(first.ownerPersonId, first.people[0].id);
  assert.deepEqual(first.vendors, []);
  assert.deepEqual(await readDirectory(env, admin.user.id), first);
  assert.deepEqual(await taskIdentity(admin.req, env), {
    ownerId: admin.user.id,
    personId: first.ownerPersonId,
    admin: true,
    directory: first,
    userId: admin.user.id,
  });
  const second = await directory(env, other);
  assert.notEqual(first.ownerPersonId, second.ownerPersonId);
  assert.deepEqual([...env.PHOTOS.objects.entries()], before);
  await update(env, admin, first, "add", { name: "Second shift" });
  assert.deepEqual(await directory(env, other), second);
});

test("only the owner edits a directory, ordinary accounts never acquire task rights", async () => {
  const env = fixture(),
    admin = await owner(env),
    member = await owner(env, "ordinary@example.test", "member");
  const team = await directory(env, admin);
  const args = { expectedRevision: team.revision, action: "add", name: "New" };
  for (const cookie of ["", member.cookie]) {
    assert.equal((await handleTeam(request("team", cookie), env)).status, 401);
    assert.equal(
      (await handleTeam(request("team", cookie, args), env)).status,
      401,
    );
    assert.equal(await taskIdentity(request("team", cookie), env), null);
  }
  assert.equal(
    (
      await handleTeam(
        request("team", admin.cookie, args, "https://external.test"),
        env,
      )
    ).status,
    403,
  );
  assert.equal((await handleTeam(request("team/activate"), env)).status, 405);
  assert.equal(
    (
      await handleAccounts(
        request("accounts", "", {
          action: "register",
          email: memberEmail,
          password,
        }),
        env,
      )
    ).status,
    410,
  );
  for (const email of [admin.user.email, member.user.email]) {
    assert.equal(
      (await edit(env, admin, team, "invite", { id: team.people[1].id, email }))
        .status,
      409,
    );
  }
  assert.deepEqual(await directory(env, admin), team);
});

test("edits keep immutable IDs, reserve old names and separate vendors from sign-in", async () => {
  const env = fixture(),
    admin = await owner(env);
  let d = await directory(env, admin);
  const id = d.people[1].id;
  for (const name of [" ", null, "\nBad", "x".repeat(121)])
    assert.equal((await edit(env, admin, d, "add", { name })).status, 400);
  d = await update(env, admin, d, "rename", { id, name: " Wesley  Cole " });
  assert.deepEqual(d.people[1], {
    id,
    name: "Wesley Cole",
    archived: false,
    aliases: ["Wes"],
  });
  d = await update(env, admin, d, "archive", { id });
  assert.equal(d.people[1].archived, true);
  for (const name of [" WES ", "Wesley   Cole"])
    assert.equal((await edit(env, admin, d, "add", { name })).status, 409);
  assert.equal(
    (await edit(env, admin, d, "invite", { id, email: memberEmail })).status,
    409,
  );
  d = await update(env, admin, d, "restore", { id });
  d = await update(env, admin, d, "rename", { id, name: "Wes" });
  assert.deepEqual(d.people[1], {
    id,
    name: "Wes",
    archived: false,
    aliases: ["Wesley Cole"],
  });
  d = await update(env, admin, d, "add", { kind: "vendors", id, name: "Wes" });
  const vendorId = d.addedId;
  assert.notEqual(vendorId, id);
  assert.equal(d.vendors[0].id, vendorId);
  for (const action of ["invite", "setOwner", "revoke"])
    assert.equal(
      (
        await edit(env, admin, d, action, {
          kind: "vendors",
          id: vendorId,
          email: memberEmail,
        })
      ).status,
      400,
    );
  assert.equal(
    (await edit(env, admin, d, "archive", { id: d.ownerPersonId })).status,
    409,
  );
  d = await update(env, admin, d, "setOwner", { id: null });
  assert.equal((await taskIdentity(admin.req, env)).personId, null);
  d = await update(env, admin, d, "setOwner", { id });
  assert.equal((await taskIdentity(admin.req, env)).personId, id);
  assert.equal(
    (await edit(env, admin, d, "invite", { id, email: memberEmail })).status,
    409,
  );
});

test("conditional create and update each reject lost edits, including stale client revisions", async () => {
  const env = fixture(),
    admin = await owner(env);
  for (const prefix of ["First", "Second"]) {
    const before = await directory(env, admin);
    const responses = await Promise.all(
      ["Ada", "Bea"].map((name) =>
        edit(env, admin, before, "add", { name: prefix + name }),
      ),
    );
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
    assert.equal(
      (await edit(env, admin, before, "add", { name: "Stale" })).status,
      409,
    );
    const saved = await directory(env, admin);
    assert.equal(saved.people.length, before.people.length + 1);
    assert.notEqual(saved.revision, before.revision);
  }
});

test("positions, names and departments can change without changing a person's ID or access", async () => {
  const env = fixture(),
    admin = await owner(env),
    { id, token, data } = await invite(env, admin);
  let team = await update(env, admin, data, "position", {
    id,
    position: "  CNC  Programmer ",
  });
  assert.deepEqual(team.people[1], {
    ...data.people[1],
    position: "CNC Programmer",
  });
  await ok(await activate(env, token));
  const member = await session(await login(env));
  team = await update(env, admin, await directory(env, admin), "departments", {
    id,
    departments: ["Mill"],
  });
  team = await update(env, admin, team, "rename", { id, name: "Wesley" });
  const renamed = team.people[1];
  assert.equal(renamed.position, "CNC Programmer");
  assert.deepEqual(renamed.aliases, ["Wes"]);
  assert.deepEqual(renamed.departments, ["Mill"]);
  assert.equal(renamed.id, id);
  assert.equal(renamed.access, "active");
  team = await update(env, admin, team, "position", { id, position: "Lead" });
  assert.deepEqual(team.people[1], { ...renamed, position: "Lead" });
  assert.equal((await taskIdentity(member.req, env)).personId, id);
  assert.equal(team.ownerPersonId, data.ownerPersonId);
  assert.equal(
    (await edit(env, admin, data, "position", { id, position: "Stale" }))
      .status,
    409,
  );
  team = await update(env, admin, team, "position", { id, position: " " });
  assert.equal(team.people[1].position, undefined);
  assert.equal((await taskIdentity(member.req, env)).personId, id);
  team = await update(env, admin, team, "add", {
    kind: "vendors",
    name: "Shop",
  });
  assert.equal(
    (
      await edit(env, admin, team, "position", {
        kind: "vendors",
        id: team.addedId,
        position: "Lead",
      })
    ).status,
    400,
  );
  for (const position of [null, {}, "Bad\nvalue", "x".repeat(121)])
    assert.equal(
      (await edit(env, admin, team, "position", { id, position })).status,
      400,
    );
  assert.equal((await directory(env, admin)).revision, team.revision);
});

test("one-time invitations create scoped team sessions and never expose secrets in reads", async () => {
  const env = fixture(),
    admin = await owner(env);
  const { id, data, token } = await invite(env, admin, " Wes@Example.Test ");
  assert.equal(data.people[1].access, "invited");
  assert.equal(data.people[1].email, memberEmail);
  assert.ok(Date.parse(data.people[1].expiresAt) > Date.now());
  assert.equal((await edit(env, admin, data, "setOwner", { id })).status, 409);
  assert.equal(
    (
      await edit(env, admin, data, "invite", {
        id: data.people[2].id,
        email: memberEmail,
      })
    ).status,
    409,
  );
  assert.equal((await directory(env, admin)).inviteUrl, undefined);
  assert.equal(
    (await activate(env, token, password, "https://external.test")).status,
    403,
  );
  assert.equal((await activate(env, token, "short")).status, 400);
  assert.equal(
    (await activate(env, token.replace(id, data.people[2].id))).status,
    400,
  );
  assert.equal((await login(env)).status, 401);
  const activated = await activate(env, token);
  assert.equal(activated.headers.get("set-cookie"), null);
  assert.deepEqual(await ok(activated), { ok: true, email: memberEmail });
  assert.equal((await activate(env, token)).status, 400);
  for (const { bytes } of env.PHOTOS.objects.values()) {
    const text = new TextDecoder().decode(bytes);
    assert.ok(!text.includes(token.split(".").at(-1)));
    assert.ok(!text.includes(password));
  }
  const d = await directory(env, admin);
  assert.equal(d.people[1].access, "active");
  assert.equal(d.people[1].expiresAt, undefined);
  assert.equal((await login(env, memberEmail, "wrong-but-long")).status, 401);
  const member = await session(await login(env));
  assert.deepEqual(member.user, {
    id: member.user.id,
    email: memberEmail,
    displayName: "Wes",
    role: "member",
    taskOnly: true,
    teamMember: true,
    departments: [],
    personId: id,
  });
  assert.deepEqual(await accountUser(member.req, env), member.user);
  assert.deepEqual(await taskIdentity(member.req, env), {
    ownerId: admin.user.id,
    personId: id,
    admin: false,
    userId: member.user.id,
    directory: d,
  });
  const visible = await ok(await handleTeam(member.req, env));
  assert.equal(visible.people[1].name, "Wes");
  assert.equal(visible.people[1].email, undefined);
  assert.equal(
    (await edit(env, member, d, "add", { name: "Error" })).status,
    403,
  );
  const renamed = await update(env, admin, d, "rename", { id, name: "Wesley" });
  assert.equal((await accountUser(member.req, env)).displayName, "Wesley");
  assert.equal((await taskIdentity(member.req, env)).personId, id);
  const revoked = await update(env, admin, renamed, "revoke", { id });
  assert.equal(revoked.people[1].email, undefined);
  assert.equal(revoked.people[1].access, undefined);
  assert.equal(await accountUser(member.req, env), null);
  assert.equal(await taskIdentity(member.req, env), null);
  assert.equal((await login(env)).status, 401);
});

test("expired, superseded, archived and disabled memberships fail closed", async (t) => {
  const env = fixture(),
    admin = await owner(env);
  const first = await invite(env, admin);
  const now = Date.now();
  const clock = t.mock.method(Date, "now", () => now + 86400001);
  assert.equal((await activate(env, first.token)).status, 400);
  clock.mock.restore();
  const next = await invite(env, admin);
  assert.equal((await activate(env, first.token)).status, 400);
  await ok(await activate(env, next.token));
  const original = await session(await login(env));
  const reset = await invite(env, admin);
  assert.equal(await taskIdentity(original.req, env), null);
  await ok(await activate(env, reset.token, password + "2"));
  assert.equal(await taskIdentity(original.req, env), null);
  assert.equal((await login(env)).status, 401);
  const renewed = await session(await login(env, memberEmail, password + "2"));
  assert.equal(original.user.id, renewed.user.id);
  const newEmail = "new@example.test";
  const fresh = await invite(env, admin, newEmail);
  await ok(await activate(env, fresh.token));
  assert.equal(await accountUser(renewed.req, env), null);
  assert.equal((await login(env, memberEmail, password + "2")).status, 401);
  const replacement = await session(await login(env, newEmail));
  const archived = await update(
    env,
    admin,
    await directory(env, admin),
    "archive",
    { id: fresh.id },
  );
  assert.equal(archived.people[1].access, undefined);
  assert.equal(await accountUser(replacement.req, env), null);
  await update(env, admin, archived, "restore", { id: fresh.id });
  assert.equal(await accountUser(replacement.req, env), null);
  const last = await invite(env, admin);
  await ok(await activate(env, last.token));
  const lastMember = await session(await login(env));
  const key = userKey(admin.user.id);
  const ownerRecord = await (await env.PHOTOS.get(key)).json();
  await env.PHOTOS.put(key, JSON.stringify({ ...ownerRecord, disabled: true }));
  assert.equal(await taskIdentity(lastMember.req, env), null);
  assert.equal((await login(env)).status, 401);
});

test("competing activations admit exactly one password, and never take another owner's email", async () => {
  const env = fixture(),
    one = await owner(env),
    two = await owner(env, "other@example.test");
  const first = await invite(env, one),
    other = await invite(env, two);
  const passes = [password, password + "2"];
  const attempts = await Promise.all(
    passes.map((pass) => activate(env, first.token, pass)),
  );
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await activate(env, other.token)).status, 409);
  for (const [i, pass] of passes.entries()) {
    const result = await login(env, memberEmail, pass);
    if (attempts[i].ok) {
      const signed = await session(result);
      assert.equal((await taskIdentity(signed.req, env)).ownerId, one.user.id);
    } else assert.equal(result.status, 401);
  }
});

test("partial activations leave no active credentials and the same invitation can be retried", async () => {
  const env = fixture(),
    admin = await owner(env);
  const { token } = await invite(env, admin);
  const put = env.PHOTOS.put.bind(env.PHOTOS);
  env.PHOTOS.put = async (key, ...rest) => {
    if (key.startsWith("team-directory/")) throw Error("private outage");
    return put(key, ...rest);
  };
  const failed = await activate(env, token);
  assert.equal(failed.status, 503);
  assert.doesNotMatch(await failed.text(), /private outage/);
  assert.equal((await login(env)).status, 401);
  env.PHOTOS.put = put;
  await ok(await activate(env, token));
  assert.equal((await login(env)).status, 200);
});

test("anonymous activation bounds the request stream and rejects malformed bodies", async () => {
  const env = fixture();
  const oversized = request("team/activate", "", {
    token: "a".repeat(9000),
    password,
  });
  assert.equal(oversized.headers.get("content-length"), null);
  assert.equal((await handleTeam(oversized, env)).status, 413);
  const malformed = new Request(origin + "/api/team/activate", {
    method: "POST",
    headers: { origin },
    body: "{",
  });
  assert.equal((await handleTeam(malformed, env)).status, 400);
  assert.equal(env.PHOTOS.objects.size, 0);
});

test("account failures omit private storage details from logs and responses", async (t) => {
  const env = fixture();
  const admin = await owner(env);
  const logged = t.mock.method(console, "error", () => {});
  const get = env.PHOTOS.get.bind(env.PHOTOS);
  env.PHOTOS.get = async (key) => {
    if (key === userKey(admin.user.id)) throw Error("private account fragment");
    return get(key);
  };
  const response = await login(env, admin.user.email);
  assert.equal(response.status, 500);
  const body = await response.json();
  assert.equal(body.code, "ACCOUNT_UNEXPECTED_ERROR");
  assert.equal(logged.mock.calls.length, 1);
  assert.deepEqual(logged.mock.calls[0].arguments, [
    "Account API failure",
    body.reference,
  ]);
  assert.doesNotMatch(JSON.stringify(body), /private account fragment/);
});

test(
  "native R2 grants only one concurrent activation and revokes the resulting session",
  { timeout: 90000 },
  async () => {
    const { Miniflare, Log, LogLevel } = await import("miniflare");
    const runtime = new Miniflare({
      modules: true,
      script:
        "export default {fetch(){return new Response(null,{status:404})}}",
      compatibilityDate: "2026-07-30",
      r2Buckets: { PHOTOS: "test-team" },
      log: new Log(LogLevel.ERROR),
    });
    try {
      const env = { ...fixture(), PHOTOS: await runtime.getR2Bucket("PHOTOS") };
      const admin = await owner(env);
      const { id, token } = await invite(env, admin);
      const results = await Promise.all([
        activate(env, token),
        activate(env, token),
      ]);
      assert.equal(results.filter((r) => r.ok).length, 1);
      const active = await session(await login(env));
      assert.equal((await taskIdentity(active.req, env)).personId, id);
      await update(env, admin, await directory(env, admin), "revoke", { id });
      assert.equal(await taskIdentity(active.req, env), null);
    } finally {
      await runtime.dispose();
    }
  },
);

test("unreadable directory data cannot leak through manufacturing or be overwritten", async () => {
  const env = fixture(),
    admin = await owner(env);
  const team = await directory(env, admin);
  const key = "team-directory/v1/" + admin.user.id + ".json";
  const corrupt = "private directory fragment";
  await env.PHOTOS.put(key, corrupt);
  await assert.rejects(readDirectory(env, admin.user.id), (error) => {
    assert.equal(error.status, 503);
    assert.doesNotMatch(error.message, /private directory fragment/);
    return true;
  });
  const failed = await edit(env, admin, team, "add", { name: "New" });
  assert.equal(failed.status, 503);
  assert.equal(await (await env.PHOTOS.get(key)).text(), corrupt);
});

async function linkedFixture(t) {
  const { TestD1 } = await import("./helpers/d1.mjs");
  const { initializeProjectEngine } =
    await import("../functions/api/project-engine-migrations.js");
  const db = new TestD1();
  t.after(() => db.close());
  await initializeProjectEngine(db);
  const env = { ...fixture(), WORKSHOP_DB: db };
  const admin = await owner(env);
  const record = await directory(env, admin);
  const [, wes, wyatt] = record.people;
  const id = crypto.randomUUID();
  db.sqlite
    .prepare(
      "INSERT INTO engine_projects(id,owner_id,name,revision,owner_name,created_at) VALUES(?,?,?,?,?,?)",
    )
    .run(id, admin.user.id, "Mount", crypto.randomUUID(), wes.name, "today");
  const project = () =>
    db.sqlite
      .prepare("SELECT owner_name,revision FROM engine_projects WHERE id=?")
      .get(id);
  const settings = () =>
    JSON.parse(
      db.sqlite
        .prepare("SELECT value FROM website_settings WHERE id='global'")
        .get().value,
    );
  return { env, admin, db, id, project, settings, record, wes, wyatt };
}

test("linked directory rename, archive and default ownership require a real, active handoff", async (t) => {
  const { env, admin, db, project, record, wes, wyatt, settings } =
    await linkedFixture(t);
  const change = (directory, action, args) =>
    edit(env, admin, directory, action, args);
  const initial = project();
  assert.equal((await change(record, "archive", { id: wes.id })).status, 409);
  assert.equal(
    (await change(record, "archive", { id: wes.id, transferTo: wes.id }))
      .status,
    409,
  );
  assert.equal(
    (await change(record, "archive", { id: wes.id, transferTo: "unknown" }))
      .status,
    409,
  );
  assert.deepEqual(initial, project());
  assert.equal((await directory(env, admin)).revision, record.revision);
  const renamed = await ok(
    await change(record, "rename", { id: wes.id, name: "Wesley" }),
  );
  assert.equal(renamed.people[1].id, wes.id);
  assert.equal(project().owner_name, "Wesley");
  assert.notEqual(project().revision, initial.revision);
  assert.deepEqual(settings().owners, ["Ryan", "Wesley", "Wyatt"]);
  assert.equal(
    (await change(record, "archive", { id: wes.id, transferTo: wyatt.id }))
      .status,
    409,
  );
  const archived = await ok(
    await change(renamed, "archive", { id: wes.id, transferTo: wyatt.id }),
  );
  assert.equal(archived.people[1].transferredTo, wyatt.id);
  assert.equal(archived.people[1].archived, true);
  assert.equal(project().owner_name, "Wyatt");
  assert.deepEqual(settings().owners, ["Ryan", "Wyatt"]);
  assert.equal(
    (await change(archived, "setOwner", { id: wyatt.id })).status,
    409,
  );
  const changed = await ok(
    await change(archived, "setOwner", { id: wyatt.id, transferTo: wyatt.id }),
  );
  assert.equal(changed.ownerPersonId, wyatt.id);
  assert.equal(settings().defaultOwner, "Wyatt");
  assert.equal(
    db.sqlite
      .prepare(
        "SELECT COUNT(*) AS n FROM team_directory_commits WHERE applied=1",
      )
      .get().n,
    3,
  );
});

test("a concurrent project change aborts every duty write and restores the prior directory", async (t) => {
  const { env, admin, db, id, project, record, wes, wyatt, settings } =
    await linkedFixture(t);
  const newer = crypto.randomUUID();
  const put = env.PHOTOS.put.bind(env.PHOTOS);
  env.PHOTOS.put = async (key, raw, options) => {
    if (key.startsWith("team-directory/") && JSON.parse(raw).pendingChange)
      db.sqlite
        .prepare("UPDATE engine_projects SET revision=? WHERE id=?")
        .run(newer, id);
    return put(key, raw, options);
  };
  const result = await edit(env, admin, record, "archive", {
    id: wes.id,
    transferTo: wyatt.id,
  });
  assert.equal(result.status, 409);
  assert.deepEqual(await directory(env, admin), record);
  assert.equal(project().owner_name, wes.name);
  assert.equal(project().revision, newer);
  assert.ok(settings().owners.includes(wes.name));
  env.PHOTOS.put = put;
  assert.equal(
    (
      await edit(env, admin, record, "archive", {
        id: wes.id,
        transferTo: wyatt.id,
      })
    ).status,
    200,
  );
});

test("a lost directory finalization uses the committed handoff and a subsequent edit can recover", async (t) => {
  const { env, admin, project, record, wes, wyatt } = await linkedFixture(t);
  const put = env.PHOTOS.put.bind(env.PHOTOS);
  env.PHOTOS.put = async (key, raw, options) => {
    if (key.startsWith("team-directory/") && !JSON.parse(raw).pendingChange)
      throw Error("interrupted final write");
    return put(key, raw, options);
  };
  const updated = await update(env, admin, record, "archive", {
    id: wes.id,
    transferTo: wyatt.id,
  });
  assert.deepEqual(await directory(env, admin), updated);
  assert.equal(project().owner_name, wyatt.name);
  env.PHOTOS.put = put;
  const newName = await update(env, admin, updated, "rename", {
    id: wyatt.id,
    name: "Shop lead",
  });
  assert.equal(project().owner_name, "Shop lead");
  assert.deepEqual(await directory(env, admin), newName);
});

test("legacy project owners become stable people without creating credentials or persisting on read", async (t) => {
  const { env, admin, db, settings } = await linkedFixture(t);
  const old = settings();
  old.owners.push("Inventory Lead");
  old.defaultOwner = "Inventory Lead";
  db.sqlite
    .prepare("UPDATE website_settings SET value=? WHERE id='global'")
    .run(JSON.stringify(old));
  const first = await directory(env, admin),
    again = await directory(env, admin);
  assert.deepEqual(first, again);
  const lead = first.people.find((p) => p.name === "Inventory Lead");
  assert.ok(lead?.id);
  assert.equal(lead.access, undefined);
  assert.equal(
    await env.PHOTOS.get("team-directory/v1/" + admin.user.id + ".json"),
    null,
  );
  const renamed = await update(env, admin, first, "rename", {
    id: lead.id,
    name: "Buyer",
  });
  assert.equal(settings().defaultOwner, "Buyer");
  assert.equal(renamed.people.find((p) => p.name === "Buyer").id, lead.id);
});

test("archiving a collection owner requires a handoff and restoring them leaves the new owner in place", async () => {
  const env = fixture(),
    admin = await owner(env);
  const original = await directory(env, admin);
  const [, from, to] = original.people;
  const key = "part-organization/" + admin.user.id + ".json";
  const lists = {
    pinned: ["example"],
    commonStock: [],
    collections: [
      {
        name: "Fixture parts",
        description: "",
        id: "fixture",
        ownerId: from.id,
        partIds: ["example"],
      },
    ],
  };
  await env.PHOTOS.put(key, JSON.stringify(lists));
  assert.equal(
    (await edit(env, admin, original, "archive", { id: from.id })).status,
    409,
  );
  const renamed = await update(env, admin, original, "rename", {
    id: from.id,
    name: "Assembly lead",
  });
  const archived = await update(env, admin, renamed, "archive", {
    id: from.id,
    transferTo: to.id,
  });
  // No visit to Parts between the handoff and the restore.
  await update(env, admin, archived, "restore", { id: from.id });
  lists.collections[0].ownerId = to.id;
  assert.deepEqual(await (await env.PHOTOS.get(key)).json(), lists);
});

test("Transfer and change moves collections once and permits later assignment back to an active person", async () => {
  const env = fixture();
  const admin = await owner(env);
  const team = await directory(env, admin);
  const [first, second] = team.people;
  const lists = async (body, status = 200) => {
    const req = new Request(
      origin + "/api/project-engine/part-organization",
      body
        ? {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }
        : {},
    );
    const response = await partOrganization(req, env.PHOTOS, admin.user.id);
    assert.equal(response.status, status);
    return response.json();
  };
  const collection = {
    name: "Tooling",
    description: "",
    id: "cutters",
    partIds: ["fixture"],
    ownerId: first.id,
  };
  const old = await lists({ ...(await lists()), collections: [collection] });
  const handoff = await update(env, admin, team, "setOwner", {
    id: second.id,
    transferTo: second.id,
  });
  assert.ok(!handoff.people.find((p) => p.id === first.id).archived);
  await lists({ ...old, collections: [] }, 409);
  const moved = await lists();
  assert.equal(moved.collections[0].ownerId, second.id);
  const returned = await lists({ ...moved, collections: [collection] });
  assert.equal((await lists()).collections[0].ownerId, first.id);
  const renamed = await lists({
    ...returned,
    collections: [{ ...collection, name: "Jigs" }],
  });
  assert.deepEqual(await lists(), renamed);
  assert.equal(renamed.collections[0].ownerId, first.id);
  const back = await update(env, admin, handoff, "setOwner", {
    id: first.id,
    transferTo: first.id,
  });
  await update(env, admin, back, "setOwner", {
    id: second.id,
    transferTo: second.id,
  });
  const final = await lists();
  assert.equal(final.collections[0].ownerId, second.id);
  assert.deepEqual(await lists(), final);
});

test("team members share company records while live memberships govern each action", async (t) => {
  const { env, admin } = await linkedFixture(t);
  const { id, token } = await invite(env, admin);
  await ok(await activate(env, token));
  const employee = await session(await login(env));
  const api = (who, path, body, originOverride) =>
    worker.fetch(request(path, who.cookie, body, originOverride), env, {});
  const account = async () => (await ok(await api(employee, "accounts"))).user;
  const set = async (departments) =>
    update(env, admin, await directory(env, admin), "departments", {
      id,
      departments,
    });
  const project = "project-engine/projects/" + crypto.randomUUID();
  const create = await ok(
    await api(admin, project, {
      name: "Fixture",
      operationId: crypto.randomUUID(),
      expectedRevision: null,
    }),
  );
  const base = {
    expectedRevision: create.revision,
    operationId: crypto.randomUUID(),
    details: { name: "Nest", fields: { supply: "made" } },
  };
  const read = () => api(employee, project + "/state");
  const write = (body = base) => api(employee, project + "/items", body);
  assert.deepEqual((await account()).departments, []);
  assert.equal((await ok(await read())).project.name, "Fixture");
  assert.equal(
    (await write({ ...base, departments: ["Engineering"], admin: true }))
      .status,
    403,
  );
  assert.equal(
    (await api(employee, "project-engine/settings", { value: {} })).status,
    403,
  );
  assert.equal((await api(employee, "site-data-backup")).status, 401);
  assert.equal(
    (
      await api(employee, "team", {
        action: "departments",
        id,
        departments: ["Engineering"],
      })
    ).status,
    403,
  );
  const first = await set(["Machining", "Sales"]);
  assert.deepEqual((await account()).departments, ["Machining", "Sales"]);
  assert.equal((await write()).status, 403);
  assert.equal(
    (
      await api(employee, "team", {
        expectedRevision: first.revision,
        kind: "vendors",
        action: "add",
        name: "Test supplier",
      })
    ).status,
    403,
  );
  await set(["Engineering", "Purchasing"]);
  assert.equal(
    (await api(employee, project + "/items", base, "https://untrusted.test"))
      .status,
    403,
  );
  const made = await ok(await write());
  assert.equal(
    (await ok(await api(admin, project + "/state"))).items[0].id,
    made.itemId,
  );
  const revision = (await directory(env, admin)).revision;
  const saved = await ok(
    await api(employee, "team", {
      expectedRevision: revision,
      kind: "vendors",
      action: "add",
      name: "Test supplier",
    }),
  );
  assert.equal(saved.people.find((p) => p.id === id).email, undefined);
  assert.equal(saved.vendors.at(-1).name, "Test supplier");
  await set([]);
  assert.equal((await write()).status, 403);
  assert.equal((await ok(await read())).items.length, 1);
  await update(env, admin, await directory(env, admin), "revoke", { id });
  assert.equal((await read()).status, 401);
});
