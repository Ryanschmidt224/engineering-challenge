import test from "node:test";
import assert from "node:assert/strict";
import {
  directoryHref,
  manufacturingHref,
  workOrderHref,
  partHref,
  placementHref,
  standaloneSource,
} from "../assets/part-links.js";
import { createProjectClient } from "../assets/project-client.js";

const part = {
  partId: "a".repeat(32),
  projectId: crypto.randomUUID(),
  itemId: crypto.randomUUID(),
  occurrenceId: crypto.randomUUID(),
};

test("part links use only the company ID and safe return filters, while placement links retain build coordinates", () => {
  const direct = new URL(
    partHref(part, {
      details: true,
      directory:
        "?q=NR&partId=other&usage=multiple&collection=grp1&new=workshop&project=other",
    }),
    "https://example.test",
  );
  assert.equal(direct.pathname, "/project.html");
  assert.deepEqual(Object.fromEntries(direct.searchParams), {
    partId: part.partId,
    from: "parts",
    show: "details",
    list: "q=NR&usage=multiple&collection=grp1",
  });
  assert.equal(
    directoryHref(direct.searchParams),
    "/items.html?q=NR&usage=multiple&collection=grp1",
  );
  const placement = placementHref(part);
  assert.equal(
    placement,
    `/project.html?project=${part.projectId}&item=${part.itemId}&occurrence=${part.occurrenceId}`,
  );
  assert.equal(
    partHref({ ...part, partId: undefined }),
    placement + "&from=parts",
  );
});

test("work order links go directly to the released job, while setup and batch links retain their placement", () => {
  const order = { ...part, workOrderId: "order", opId: "inspect" };
  const run = "/inventory.html?job=order&run=1&operation=inspect#manufacturing";
  assert.equal(manufacturingHref(order), run);
  assert.equal(manufacturingHref({ ...order, fromParts: true }), run);
  assert.equal(
    workOrderHref("order", null, ""),
    "/inventory.html?job=order&run=1&materials=#manufacturing",
  );
  assert.equal(
    workOrderHref("order", null, "bar & stock"),
    "/inventory.html?job=order&run=1&materials=bar+%26+stock#manufacturing",
  );
  assert.equal(
    manufacturingHref({ ...part, opId: "inspect" }),
    placementHref(part) + "&operation=inspect",
  );
  assert.equal(
    manufacturingHref({ ...part, fromParts: true, opId: "inspect" }),
    partHref(part) + "&operation=inspect",
  );
  assert.equal(
    manufacturingHref({
      ...part,
      fromParts: true,
      batchId: "lot",
      opId: "mill",
    }),
    partHref(part) + "&batch=lot",
  );
});

test("loading a part uses the authenticated lookup once and reuses the loaded directory for history", async () => {
  const urls = [];
  const client = createProjectClient({
    fetcher: async (url, options) => {
      assert.equal(options.credentials, "same-origin");
      assert.equal(options.cache, "no-store");
      urls.push(url);
      return Response.json(
        url.endsWith("/state")
          ? {
              project: { id: part.projectId, revision: "current" },
              libraryItems: [part],
            }
          : part,
      );
    },
  });
  await assert.rejects(client.resolvePart("../projects"), /Invalid part link/);
  assert.deepEqual(await client.resolvePart(part.partId), part);
  const state = await client.load(part.projectId);
  assert.deepEqual(await client.resolvePart(part.partId), part);
  assert.deepEqual(urls, [
    "/api/project-engine/parts/" + part.partId,
    "/api/project-engine/projects/" + part.projectId + "/state",
  ]);
  const wrongId = "b".repeat(32);
  await assert.rejects(client.resolvePart(wrongId), {
    code: "PROJECT_RESPONSE_UNREADABLE",
  });
  const url = new URL("https://example.test/project.html?partId=" + wrongId);
  assert.throws(() => standaloneSource(state, part.itemId, url), /unavailable/);
});
