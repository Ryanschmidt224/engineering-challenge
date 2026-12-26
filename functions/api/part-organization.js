import {
  claim,
  hasPartsOwners,
  isPartsOwner,
  listsKey,
  readLists,
} from "./part-migration-store.js";
import { initialCollections, reconcileCatalog } from "./initial-collections.js";
import { privateJson as json } from "./http.js";
import { readBounded } from "./project-engine-files.js";

const only = (r, keys) =>
  r &&
  typeof r === "object" &&
  !Array.isArray(r) &&
  Object.keys(r).every((k) => keys.includes(k));
const clean = (s, max) =>
  typeof s === "string" &&
  s.length <= max &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s);
const keys = (list) =>
  Array.isArray(list) &&
  list.length <= 30000 &&
  new Set(list).size === list.length &&
  list.every(
    (k) =>
      typeof k === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_:/.-]{0,144}$/.test(k),
  );
export function validOrganization(data) {
  if (
    !only(data, ["collections", "pinned", "commonStock"]) ||
    !keys(data.pinned) ||
    !keys(data.commonStock) ||
    !Array.isArray(data.collections) ||
    data.collections.length > 1000
  )
    return false;
  const ids = new Set(),
    names = new Set();
  for (const c of data.collections) {
    if (
      !only(c, ["name", "id", "description", "partIds"]) ||
      typeof c.id !== "string" ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(c.id) ||
      ids.has(c.id) ||
      !clean(c.name, 72) ||
      !c.name.trim() ||
      !clean(c.description, 220) ||
      !keys(c.partIds)
    )
      return false;
    const name = c.name.trim().toLowerCase();
    if (names.has(name)) return false;
    names.add(name);
    ids.add(c.id);
  }
  return true;
}

// Membership is a small index of stable references, never a second copy
// of a part, inventory ledger, engineering release, or replenishment policy.
// It is covered by whole-site R2 backups. Compare-and-swap protects tabs
// editing different lists from overwriting one another's changes.
export async function partOrganization(request, bucket, account, db) {
  const key = listsKey(account);
  if (request.method === "GET") {
    let obj = await bucket.get(key);
    if (!obj) {
      // A missing migrated index requires recovery. Never recreate old
      // workspace shortcuts or a collection that the owner already removed.
      if ((await hasPartsOwners(db)) && (await isPartsOwner(db, account)))
        return json(
          { error: "Restore the saved Parts organization before editing." },
          503,
        );
      const collections = await initialCollections(db, account);
      if (collections.length) {
        const seed = { collections, pinned: [], commonStock: [] };
        if (
          !validOrganization(seed) ||
          new TextEncoder().encode(JSON.stringify(seed)).length > 1900000
        )
          return json(
            {
              error:
                "Large legacy directories require review before creating collections.",
            },
            409,
          );
        const first = await bucket.put(key, JSON.stringify(seed), {
          onlyIf: { etagDoesNotMatch: "*" },
          httpMetadata: { contentType: "application/json" },
        });
        if (first) return json({ ...seed, account, revision: first.etag });
        obj = await bucket.get(key);
      }
    }
    const { data, revision, pending } = await readLists(obj, db, account);
    if (!validOrganization(data))
      return json(
        { error: "Part organization needs review. Saved data is unchanged." },
        503,
      );
    if (obj && !pending && (await reconcileCatalog(db, account, data))) {
      const next = await bucket.put(key, JSON.stringify(data), {
        onlyIf: { etagMatches: obj.etag },
        httpMetadata: { contentType: "application/json" },
      });
      if (!next)
        return json(
          { error: "Reload Parts to see the latest membership." },
          409,
        );
      return json({ ...data, account, revision: next.etag });
    }
    return json({ ...data, account, revision });
  }
  if (request.method !== "PUT")
    return json({ error: "Method not allowed" }, 405);
  if (
    !/^application\/json(?:\s*;|$)/i.test(
      request.headers.get("content-type") || "",
    )
  )
    return json({ error: "Use a JSON request." }, 415);
  let body;
  try {
    body = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        await readBounded(request, 2 * 1024 * 1024),
      ),
    );
  } catch (error) {
    return json(
      { error: "Invalid or oversized parts list." },
      error.status === 413 ? 413 : 400,
    );
  }
  if (!body || typeof body !== "object")
    return json({ error: "Invalid parts list." }, 400);
  const { account: loaded, revision, ...data } = body;
  if (loaded !== account)
    return json({ error: "Reload Parts before saving." }, 409);
  if (
    !(
      revision === null ||
      (typeof revision === "string" && /^[\w-]{1,128}$/.test(revision))
    ) ||
    !validOrganization(data)
  )
    return json(
      { error: "Check collection names, descriptions and selected parts." },
      400,
    );
  // Old clients must not reintroduce workspace links, even if identical
  // serialized list data has reused an earlier content ETag.
  const linksWorkspace = [
    data.commonStock,
    data.pinned,
    ...data.collections.map((group) => group.partIds),
  ].some((list) => list.some((id) => id.startsWith("workspace:")));
  if (
    (linksWorkspace || revision === null) &&
    (await hasPartsOwners(db)) &&
    (await isPartsOwner(db, account))
  )
    return json(
      { error: "Open the current Parts directory before saving." },
      409,
    );
  const pending = revision?.startsWith("pending_");
  if (pending && (!db || !(await claim(db, account, crypto.randomUUID()))))
    return json(
      { error: "Parts is already active. Reload before saving." },
      409,
    );
  const result = await bucket.put(key, JSON.stringify(data), {
    onlyIf:
      revision === null
        ? { etagDoesNotMatch: "*" }
        : {
            etagMatches: pending ? revision.slice("pending_".length) : revision,
          },
    httpMetadata: { contentType: "application/json" },
  });
  return result
    ? json({ ...data, account, revision: result.etag })
    : json({ error: "Another edit was saved first. Reload Parts." }, 409);
}
