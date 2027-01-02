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
import { loadDirectory } from "./team-directory.js";
import { resolveCollectionOwners } from "./collection-owners.js";
import { workspaceFeatures } from "./workspace-features.js";
import { uuid } from "./project-state.js";

const only = (r, keys) =>
  r &&
  typeof r === "object" &&
  !Array.isArray(r) &&
  Object.keys(r).every((k) => keys.includes(k));
const clean = (s, max) =>
  typeof s === "string" &&
  s.length <= max &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s);
export const validCollectionId = (id) =>
  typeof id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
export const validPartReferences = (list) =>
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
    !validPartReferences(data.pinned) ||
    !validPartReferences(data.commonStock) ||
    !Array.isArray(data.collections) ||
    data.collections.length > 1000
  )
    return false;
  const ids = new Set(),
    numbers = new Set(),
    names = new Set();
  for (const c of data.collections) {
    if (
      !only(c, [
        "name",
        "id",
        "description",
        "number",
        "partIds",
        "pinned",
        "ownerId",
        "ownerHandoffAt",
      ]) ||
      (Object.hasOwn(c, "ownerHandoffAt") &&
        (!c.ownerId || !clean(c.ownerHandoffAt, 32))) ||
      (Object.hasOwn(c, "ownerId") && !uuid(c.ownerId)) ||
      (Object.hasOwn(c, "pinned") && typeof c.pinned !== "boolean") ||
      !validCollectionId(c.id) ||
      ids.has(c.id) ||
      !clean(c.name, 72) ||
      !c.name.trim() ||
      !clean(c.description, 220) ||
      !validPartReferences(c.partIds)
    )
      return false;
    if (Object.hasOwn(c, "number")) {
      if (
        typeof c.number !== "string" ||
        !/^[A-Z0-9][A-Z0-9._-]{0,15}$/i.test(c.number)
      )
        return false;
      const code = c.number.toUpperCase();
      if (numbers.has(code)) return false;
      numbers.add(code);
    }
    const name = c.name.trim().toLowerCase();
    if (names.has(name)) return false;
    names.add(name);
    ids.add(c.id);
  }
  return true;
}

const hasOwners = (data) => data.collections.some((c) => c.ownerId);

async function checkOwners(data, revision, env, account, key) {
  // Old links to missing people can be cleared or kept through unrelated
  // edits. They cannot be copied to another collection or newly assigned.
  const {
    data: before,
    revision: stored,
    pending,
  } = await readLists(
    revision === null ? null : await env.PHOTOS.get(key),
    env.WORKSHOP_DB,
    account,
  );
  if (revision !== stored || !validOrganization(before))
    return json({ error: "Reload Parts before saving." }, 409);
  if (!hasOwners(before) && !hasOwners(data)) return;
  const directory = await loadDirectory(env, account);
  // The People handoff may have committed without a Parts read yet. Check
  // the stored list even if this edit removes the last assignment. A staged
  // migration projects the handoff on GET until its first ordinary write.
  if (resolveCollectionOwners(before, directory.data) && !pending)
    return json({ error: "Collection ownership changed. Reload Parts." }, 409);
  const prior = new Map(before.collections.map((c) => [c.id, c]));
  const people = new Map(directory.data.people.map((p) => [p.id, p]));
  const changed = [];
  for (const group of data.collections) {
    const previous = prior.get(group.id);
    const assigning = previous?.ownerId !== group.ownerId;
    if (assigning) changed.push(group);
    // Only the server can acknowledge a previous handoff. A person who
    // once transferred duties may receive new collections at any time.
    const handoff = assigning
      ? people.get(group.ownerId)?.transferredAt
      : previous?.ownerHandoffAt;
    if (handoff) group.ownerHandoffAt = handoff;
    else delete group.ownerHandoffAt;
  }
  if (!changed.length) return;
  if (!(await workspaceFeatures(env.WORKSHOP_DB)).team)
    return json({ error: "Team management is off in Website settings." }, 403);
  if (
    changed.some(
      (c) =>
        c.ownerId && (!people.has(c.ownerId) || people.get(c.ownerId).archived),
    )
  )
    return json(
      {
        error:
          "Choose an active collection owner from People or select Unassigned.",
      },
      400,
    );
}

const ownersUnavailable = () =>
  json(
    { error: "Collection owners are unavailable. Reload Parts to try again." },
    503,
  );

// Membership is a small index of stable references, never a second copy
// of a part, inventory ledger, engineering release, or replenishment policy.
// It is covered by whole-site R2 backups. Compare-and-swap protects tabs
// editing different lists from overwriting one another's changes.
export async function partOrganization(request, bucket, account, db) {
  const key = listsKey(account);
  const env = { PHOTOS: bucket, WORKSHOP_DB: db };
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
    let transferred = false;
    if (hasOwners(data)) {
      try {
        const directory = await loadDirectory(env, account);
        transferred = resolveCollectionOwners(data, directory.data);
      } catch {
        return ownersUnavailable();
      }
    }
    // Keep transferred People and promoted catalog links in one guarded save.
    if (
      obj &&
      !pending &&
      ((await reconcileCatalog(db, account, data)) || transferred)
    ) {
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
  if (Array.isArray(data.collections))
    for (const group of data.collections) delete group?.ownerHandoffAt;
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
      {
        error:
          "Check collection names, owners, descriptions and selected parts.",
      },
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
  if (revision !== null || hasOwners(data)) {
    try {
      const issue = await checkOwners(data, revision, env, account, key);
      if (issue) return issue;
    } catch {
      return ownersUnavailable();
    }
  }
  // A stale membership editor cannot resurrect a deleted or archived draft.
  const keys = data.collections.flatMap((c) =>
    c.partIds.filter((k) => k.startsWith("development:")),
  );
  if (keys.length) {
    const current = await db
      .prepare("SELECT payload FROM development_workspaces WHERE owner=?")
      .bind(account)
      .first();
    const spaces = current ? JSON.parse(current.payload).spaces : [];
    const active = new Set(spaces.map((w) => "development:" + w.id));
    if (keys.some((k) => !active.has(k.split("/")[0])))
      return json({ error: "This development is no longer active." }, 409);
  }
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
