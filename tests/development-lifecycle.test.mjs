import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers/project-workspace.mjs";
import { developmentState } from "../functions/api/development.js";
import { numberPlan } from "../functions/api/project-part-numbers.js";
import { listsKey, readLists } from "../functions/api/part-migration-store.js";

async function setup(t) {
  const f = await fixture();
  t.after(() => f.db.close());
  const owner = f.owner.id,
    bucket = f.env.PHOTOS,
    key = listsKey(owner);
  const directory = {
    ownerPersonId: "a",
    people: [
      { id: "a", name: "Alex" },
      { id: "00000000-0000-4000-8000-000000000002", name: "Pat" },
      { id: "c", name: "Lee" },
    ],
  };
  const actor = { ownerId: owner, admin: true, personId: "a", directory };
  let data = await developmentState(f.db, actor);
  const send = async (action, args = {}, person = "a") => {
    const res = await developmentState(
      f.db,
      { ...actor, admin: person === "a", personId: person },
      {
        owner,
        revision: data.revision,
        space: data.spaces[0]?.id,
        action,
        ...args,
      },
      bucket,
    );
    if (res.revision) data = res;
    return res;
  };
  const reload = async () => (data = await developmentState(f.db, actor));
  const list = async () =>
    (await readLists(await bucket.get(key), f.db, owner)).data;
  const set = async (collections) =>
    bucket.put(
      key,
      JSON.stringify({ collections, pinned: [], commonStock: [] }),
    );
  const num = () => numberPlan(f.db, { id: f.projectId, owner_id: owner });
  const preview = () => send("preview", { prefix: "DevAA", count: 2 });
  const { numbers } = await preview();
  const w = (
    await send("collection", {
      name: "Guide",
      prefix: "DevAA",
      names: ["Jaw", ""],
      numbers,
    })
  ).spaces[0];
  const ref = "development:" + w.id + "/" + w.items[0].id;
  const groups = ["Fixtures", "Shop"].map((name, i) => ({
    name,
    id: "g" + i,
    ownerId: "00000000-0000-4000-8000-000000000002",
    partIds: ["first", ref, "last"],
    description: "",
  }));
  return { f, send, reload, list, set, groups, num, preview, w, bucket, key };
}
test("owner and pinned profiles approve independently, archive detaches and restores links in order", async (t) => {
  const { f, send, list, set, groups, num, preview, w, bucket } =
    await setup(t);
  await set(groups);
  await bucket.put(
    "directory-layouts/" + f.owner.id + "/my-parts/c.json",
    JSON.stringify({ parts: [], collections: ["g1"] }),
  );
  const { people, signature } = await send("impact");
  assert.deepEqual(
    people.map((p) => p.id),
    ["00000000-0000-4000-8000-000000000002", "c"],
  );
  const common = { signature, mode: "archive", confirm: w.id };
  const requested = await send("requestDecision", {
    ...common,
    policy: "require",
  });
  const request = requested.spaces[0].decision.id;
  const finish = { ...common, request };
  await assert.rejects(
    send("replyDecision", { request, approve: true }),
    /affected person/,
  );
  await assert.rejects(
    send("finishDecision", {
      ...finish,
      policy: "none",
      withoutApproval: true,
    }),
    /pending/,
  );
  await send(
    "replyDecision",
    { request, approve: true },
    "00000000-0000-4000-8000-000000000002",
  );
  await send("replyDecision", { request, approve: true }, "c");
  await assert.rejects(
    send("finishDecision", { ...finish, mode: "delete" }),
    /changed/,
  );
  await assert.rejects(
    send("finishDecision", finish, "00000000-0000-4000-8000-000000000002"),
    /Engineering/,
  );
  await set([groups[0]]);
  await assert.rejects(send("finishDecision", finish), /changed/);
  await set(groups);
  const archived = await send("finishDecision", finish);
  assert.equal(archived.spaces.length, 0);
  assert.deepEqual(
    (await list()).collections.map((c) => c.partIds),
    [
      ["first", "last"],
      ["first", "last"],
    ],
  );
  assert.deepEqual((await preview()).numbers, ["DevAA - 102", "DevAA - 103"]);
  const plan = await num();
  assert.throws(() => plan.checkNumber("DevAA - 100"), /reserved/);
  const restored = await send("restoreDevelopment", {
    space: w.id,
    confirm: w.id,
  });
  assert.deepEqual(restored.spaces[0], w);
  assert.deepEqual((await list()).collections, groups);
});
test("elapsed deadlines cover silence only, keep explicit objections and require final confirmation", async (t) => {
  const { send, set, groups, w, bucket, f } = await setup(t);
  await set(groups);
  // Pat objects, Lee stays silent. The cutoff must only cover Lee.
  await bucket.put(
    "directory-layouts/" + f.owner.id + "/my-parts/c.json",
    JSON.stringify({ parts: [], collections: ["g0"] }),
  );
  const { signature } = await send("impact"),
    base = { signature, mode: "delete", policy: "request", confirm: w.id };
  await assert.rejects(
    send("requestDecision", { ...base, deadline: "2020-01-01" }),
    /future/,
  );
  const result = await send("requestDecision", {
    ...base,
    deadline: new Date(Date.now() + 30000).toISOString(),
  });
  const request = result.spaces[0].decision.id;
  await assert.rejects(send("finishDecision", { ...base, request }), /pending/);
  await send(
    "replyDecision",
    { request, approve: false, note: "Need these" },
    "00000000-0000-4000-8000-000000000002",
  );
  const original = Date.now;
  try {
    Date.now = () => original() + 60000;
    await assert.rejects(
      send("finishDecision", { ...base, request }),
      /objected/,
    );
    await send(
      "replyDecision",
      { request, approve: true },
      "00000000-0000-4000-8000-000000000002",
    );
    await send("finishDecision", { ...base, request });
  } finally {
    Date.now = original;
  }
});
test("retirement applies to auto, manual, aliases and blank reservations, reissue creates only one fresh identity", async (t) => {
  const { send, set, list, groups, num, preview, w } = await setup(t);
  await set(groups);
  const { signature } = await send("impact");
  const base = { signature, mode: "delete", policy: "none", confirm: w.id };
  await assert.rejects(send("finishDecision", base), /Confirm/);
  const after = await send("finishDecision", {
    ...base,
    withoutApproval: true,
  });
  assert.equal(after.spaces.length, 0);
  assert.equal(after.retired.length, 2);
  assert.equal(after.archives.length, 0);
  assert.deepEqual((await list()).collections[0].partIds, ["first", "last"]);
  assert.deepEqual((await preview()).numbers, ["DevAA - 102", "DevAA - 103"]);
  const plan = await num();
  for (const value of [
    "DevAA - 100",
    "DEVAA100",
    "devaa-00100-dev",
    "DevAA - 101",
  ])
    assert.throws(() => plan.checkNumber(value), /retired/);
  await assert.rejects(
    send("create", {
      name: "Duplicate",
      assignNumber: false,
      details: { part_number: "devaa100" },
    }),
    /retired/,
  );
  const args = {
    index: 0,
    name: "New jaw",
    confirm: "DevAA - 100",
    reason: "Canceled before issue",
    acknowledge: true,
  };
  await assert.rejects(
    send("reissueNumber", { ...args, reason: " " }),
    /field lengths/,
  );
  await assert.rejects(
    send("reissueNumber", { ...args, confirm: "DEVAA100" }),
    /exact/,
  );
  const next = await send("reissueNumber", args);
  assert.equal(next.spaces[0].items[0].details.part_number, args.confirm);
  assert.notEqual(next.spaces[0].id, w.id);
  assert.equal(next.retired[0].reissued.reason, args.reason);
  await assert.rejects(send("reissueNumber", args), /exact/);
  assert.deepEqual((await preview()).numbers, ["DevAA - 102", "DevAA - 103"]);
});
test("final original placement retires its number atomically and keeps workspace data", async (t) => {
  const { f, reload, num, w } = await setup(t);
  const state = (await f.call("/state")).result;
  const result = await f.call(
    "/occurrences/" + state.occurrences[0].id + "/delete",
    "POST",
    { title: "Bracket" },
  );
  assert.equal(result.status, 200);
  const updated = await reload();
  const plan = await num();
  assert.equal(updated.spaces[0].id, w.id);
  assert.equal(updated.retired.length, 1);
  assert.throws(() => plan.checkNumber(state.items[0].part_number), /retired/);
});

test("a lost R2 cleanup keeps the committed side visible and restore still works", async (t) => {
  const { bucket, send, list, w, set, groups } = await setup(t);
  await set(groups);
  const first = bucket.put.bind(bucket);
  let calls = 0;
  bucket.put = async (...args) => {
    if (++calls === 2) throw Error("Simulated storage interruption");
    return first(...args);
  };
  const { signature } = await send("impact");
  await send("finishDecision", {
    mode: "archive",
    policy: "none",
    withoutApproval: true,
    confirm: w.id,
    signature,
  });
  assert.deepEqual((await list()).collections[0].partIds, ["first", "last"]);
  await send("restoreDevelopment", { space: w.id, confirm: w.id });
  assert.deepEqual((await list()).collections, groups);
});

test("a list edit during archive prevents any workspace removal", async (t) => {
  const { bucket, send, reload, w, set, groups, key } = await setup(t);
  await set(groups);
  const first = bucket.put.bind(bucket);
  bucket.put = async (...args) => {
    await first(
      key,
      JSON.stringify({ collections: [], commonStock: [], pinned: [] }),
    );
    return first(...args);
  };
  const { signature } = await send("impact");
  await assert.rejects(
    send("finishDecision", {
      mode: "archive",
      policy: "none",
      withoutApproval: true,
      confirm: w.id,
      signature,
    }),
    /membership changed/,
  );
  assert.equal((await reload()).spaces[0].id, w.id);
});
