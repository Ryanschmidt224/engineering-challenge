import { privateJson as json } from "./http.js";
import { readBounded } from "./project-engine-files.js";
import { reconcileCatalogReferences } from "./initial-collections.js";
import { listsKey, readLists } from "./part-migration-store.js";
import {
  validCollectionId,
  validOrganization,
  validPartReferences,
} from "./part-organization.js";

function validLists(value) {
  return (
    value &&
    typeof value === "object" &&
    Object.keys(value).length === 2 &&
    validPartReferences(value.parts) &&
    Array.isArray(value.collections) &&
    value.collections.length <= 1000 &&
    value.collections.every(validCollectionId) &&
    new Set(value.collections).size === value.collections.length
  );
}

async function loadLists(env, account, key) {
  const saved = await env.PHOTOS.get(key);
  let lists;
  if (saved) {
    lists = await saved.json();
    if (!validLists(lists)) return null;
  } else {
    // Only the owner's own former pins are a starting point. A saved empty
    // list is intentional. Never copy a person's assigned work or ownership.
    const { data } = await readLists(
      await env.PHOTOS.get(listsKey(account)),
      env.WORKSHOP_DB,
      account,
    );
    if (!validOrganization(data)) return null;
    lists = {
      parts: data.pinned,
      collections: data.collections
        .filter((group) => group.pinned)
        .map((group) => group.id),
    };
  }
  // Resolve a catalog selection that gained a number since the last save.
  // Preserve the first position if the number and catalog key both appear.
  await reconcileCatalogReferences(env.WORKSHOP_DB, account, [lists.parts]);
  return { account, revision: saved?.etag ?? null, ...lists };
}

export async function myParts(request, env, account) {
  // Resolve one object from the authenticated identity. Personal ordering is
  // independent of shared memberships, so neither save can undo the other.
  const key = "directory-layouts/" + account + "/my-parts.json";
  if (new URL(request.url).search)
    return json({ error: "Personal lists take no query parameters." }, 400);
  if (request.method === "GET") {
    const data = await loadLists(env, account, key);
    return data
      ? json(data)
      : json({ error: "Saved personal lists are unavailable." }, 503);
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
    const bytes = await readBounded(request, 2 * 1024 * 1024);
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    return json(
      { error: "Invalid or oversized personal lists." },
      error.status === 413 ? 413 : 400,
    );
  }
  if (!body || typeof body !== "object" || Array.isArray(body))
    return json({ error: "Invalid personal lists." }, 400);
  const { account: loaded, revision, ...lists } = body;
  // A browser tab can outlive sign-out. Its account may veto a save but
  // cannot choose which user's settings the request updates.
  if (loaded !== account)
    return json({ error: "Sign-in changed. Reload Parts before saving." }, 409);
  if (
    !validLists(lists) ||
    !(
      revision === null ||
      (typeof revision === "string" && /^[\w-]{1,128}$/.test(revision))
    )
  )
    return json({ error: "Check the selected parts and collections." }, 400);
  const saved = await env.PHOTOS.put(key, JSON.stringify(lists), {
    onlyIf:
      revision === null ? { etagDoesNotMatch: "*" } : { etagMatches: revision },
    httpMetadata: { contentType: "application/json" },
  });
  return saved
    ? json({ account, revision: saved.etag, ...lists })
    : json(
        {
          error: "Personal lists changed in another tab. Reload before saving.",
        },
        409,
      );
}
