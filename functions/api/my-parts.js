import { privateJson as json } from "./http.js";
import { readDirectory } from "./team-directory.js";
import { uuid } from "./project-state.js";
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

async function loadLists(env, account, key, profile) {
  const saved = await env.PHOTOS.get(key);
  let lists;
  if (saved) {
    lists = await saved.json();
    if (!validLists(lists)) return null;
  } else if (profile !== "owner") {
    return { account, revision: null, parts: [], collections: [] };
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

async function profileOptions(env, account) {
  // A profile chooses a saved list, never a new signed-in actor. Resolve the
  // directory under the authenticated account even if team controls are hidden.
  const { people, ownerPersonId } = await readDirectory(env, account);
  const active = people.filter((person) => !person.archived && uuid(person.id));
  const owner = active.find((person) => person.id === ownerPersonId);
  return [
    { id: "owner", name: owner?.name || "Owner" },
    ...active
      .filter((person) => person.id !== ownerPersonId)
      .map(({ id, name }) => ({ id, name })),
  ];
}

export async function myParts(request, env, account, personId = null) {
  const url = new URL(request.url);
  const explicit = !!url.search;
  const requested = explicit ? url.searchParams.get("profile") : "owner";
  const profile = personId || requested;
  if (personId && request.method==="PUT" && requested!==personId) return json({error:"You can only edit your own lists."},403);
  if (explicit && ([...url.searchParams].length !== 1 || !requested))
    return json({ error: "Choose one list profile." }, 400);
  if (!["GET", "PUT"].includes(request.method))
    return json({ error: "Method not allowed" }, 405);

  // Resolve the profile after reading the upload. An owner may archive
  // a person or change assignments while another tab is still sending data.
  let lists, revision;
  if (request.method === "PUT") {
    if (
      !/^application\/json(?:\s*;|$)/i.test(
        request.headers.get("content-type") || "",
      )
    )
      return json({ error: "Use a JSON request." }, 415);
    let body;
    try {
      const bytes = await readBounded(request, 2 * 1024 * 1024);
      body = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      );
    } catch (error) {
      return json(
        { error: "Invalid or oversized personal lists." },
        error.status === 413 ? 413 : 400,
      );
    }
    if (!body || typeof body !== "object" || Array.isArray(body))
      return json({ error: "Invalid personal lists." }, 400);
    let loaded;
    ({ account: loaded, revision, ...lists } = body);
    // A browser tab can outlive sign-out. Its account may veto a save but
    // cannot choose which user's settings the request updates.
    if (loaded !== account)
      return json(
        { error: "Sign-in changed. Reload Parts before saving." },
        409,
      );
    if (explicit) {
      if (lists.profile !== profile)
        return json(
          { error: "Profile changed. Reload Parts before saving." },
          409,
        );
      delete lists.profile;
    }
    if (
      !validLists(lists) ||
      !(
        revision === null ||
        (typeof revision === "string" && /^[\w-]{1,128}$/.test(revision))
      )
    )
      return json({ error: "Check the selected parts and collections." }, 400);
  }
  // Keep old clients and the owner's original pins on the same object. Only
  // a current directory ID can select a separate list inside this account.
  let metadata = {};
  if (explicit) {
    try {
      const profiles = await profileOptions(env, account);
      if (!profiles.some((person) => person.id === profile))
        return json(
          { error: "This profile is unavailable. Reload Parts." },
          404,
        );
      metadata = personId ? {profile, profiles:profiles.filter(p=>p.id===profile), signedInProfile:true} : { profile, profiles };
    } catch (error) {
      return json({ error: error.message }, error.status || 503);
    }
  }
  const key =
    "directory-layouts/" +
    account +
    (profile === "owner" ? "/my-parts.json" : "/my-parts/" + profile + ".json");
  if (request.method === "GET") {
    const data = await loadLists(env, account, key, profile);
    return data
      ? json({ ...data, ...metadata })
      : json({ error: "Saved personal lists are unavailable." }, 503);
  }
  const saved = await env.PHOTOS.put(key, JSON.stringify(lists), {
    onlyIf:
      revision === null ? { etagDoesNotMatch: "*" } : { etagMatches: revision },
    httpMetadata: { contentType: "application/json" },
  });
  return saved
    ? json({ account, revision: saved.etag, ...lists, ...metadata })
    : json(
        {
          error: "Personal lists changed in another tab. Reload before saving.",
        },
        409,
      );
}
