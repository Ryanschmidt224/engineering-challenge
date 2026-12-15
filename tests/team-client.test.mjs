import test from "node:test";
import assert from "node:assert/strict";
import { addTeamName, getTeam, updateTeam } from "../assets/team-client.js";

const ryan = {
  id: "p1",
  name: "Ryan",
  archived: false,
  aliases: ["Ryan Schmidt"],
};
const directory = {
  revision: "1",
  ownerPersonId: "p1",
  people: [ryan],
  vendors: [],
};

test("concurrent directory reads share one request and a late result cannot undo a successful save", async (t) => {
  let finishRead;
  const next = { ...directory, revision: "2", ownerPersonId: null };
  const fetcher = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "/api/team");
    assert.equal(options.cache, "no-store");
    if (options.method === "POST") {
      assert.deepEqual(JSON.parse(options.body), {
        action: "setOwner",
        kind: "people",
        id: null,
        expectedRevision: "1",
      });
      return Response.json(next);
    }
    if (!finishRead)
      return new Promise((resolve) => {
        finishRead = resolve;
      });
    return Response.json(next);
  });
  const first = getTeam();
  assert.equal(getTeam(), first);
  await updateTeam(directory, { action: "setOwner", kind: "people", id: null });
  finishRead(Response.json(directory));
  assert.deepEqual(await first, next);
  assert.equal(fetcher.mock.callCount(), 3);
});

test("Enter new name resolves former names across case and spacing and refuses archived names", async (t) => {
  const vendor = { id: "v1", name: "Metal Company", archived: true };
  const fetcher = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ ...directory, vendors: [vendor] }),
  );
  assert.deepEqual(await addTeamName("people", "  ＲＹＡＮ    schmidt "), ryan);
  await assert.rejects(
    addTeamName("vendors", "Metal Company"),
    /Restore Metal Company/,
  );
  assert.equal(fetcher.mock.callCount(), 2);
});

test("an interrupted add checks the saved names instead of duplicating a vendor", async (t) => {
  const vendor = { id: "v1", name: "Foundry", archived: false };
  let persisted = directory;
  let writes = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (options.method === "POST") {
      writes++;
      persisted = { ...directory, revision: "2", vendors: [vendor] };
      throw Error("Response lost");
    }
    return Response.json(persisted);
  });
  assert.deepEqual(await addTeamName("vendors", "Foundry"), vendor);
  assert.equal(writes, 1);
});
