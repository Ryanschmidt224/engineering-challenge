// One conditional write covers the directory, outstanding invitations and active
// memberships. Logins and task requests always consult this same object.
import { resolvedVersion } from "./directory-commit.js";
import { projectOwners } from "../../assets/project-owners.js";

export class TeamError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function staleDirectory() {
  return new TeamError(409, "The team list changed. Refresh and try again.");
}

function directoryKey(ownerId) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(ownerId)) throw Error("Invalid owner ID");
  return "team-directory/v1/" + ownerId + ".json";
}

// Deterministic UUIDs allow existing assignments to resolve before any settings
// have been saved. Merely reading a directory never creates an object.
async function defaultPerson(ownerId, name) {
  const hash = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(JSON.stringify(["team-v1", ownerId, name])),
    ),
  );
  hash[6] = (hash[6] & 15) | 128;
  hash[8] = (hash[8] & 63) | 128;
  const id = Array.from(
    hash.slice(0, 16),
    (byte, i) =>
      ([4, 6, 8, 10].includes(i) ? "-" : "") +
      byte.toString(16).padStart(2, "0"),
  ).join("");
  return { id, name, aliases: [], archived: false };
}

// Resolve legacy owner labels once, without creating an account, granting
// access, or writing anything on read. An earlier name is still reserved by
// its directory ID, including after an archive.
const normalized = (name) =>
  name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
async function linkLegacyOwners(db, data) {
  if (!db || data.linkedOwners) return;
  if (
    !(await db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='website_settings'",
      )
      .first())
  )
    return;
  const row = await db
    .prepare("SELECT value FROM website_settings WHERE id='global'")
    .first();
  if (!row) return;
  const labels = JSON.parse(row.value).owners;
  const seen = new Set(
    data.people.flatMap((p) => [p.name, ...(p.aliases || [])].map(normalized)),
  );
  for (const raw of labels || []) {
    const label = raw.trim().replace(/\s+/g, " ");
    if (!label || label.length > 80 || seen.has(normalized(label))) continue;
    data.people.push(await defaultPerson(data.ownerId, label));
    seen.add(normalized(label));
  }
  data.linkedOwners = true;
}
export async function loadDirectory(env, ownerId) {
  const key = directoryKey(ownerId);
  const file = await env.PHOTOS.get(key);
  let data;
  if (!file) {
    const people = await Promise.all(
      projectOwners.map((name) => defaultPerson(ownerId, name)),
    );
    data = {
      ownerId,
      revision: "initial-v1",
      ownerPersonId: people.find((p) => p.name === "Ryan")?.id ?? null,
      people,
      vendors: [],
    };
  } else {
    data = await resolvedVersion(
      env.WORKSHOP_DB,
      JSON.parse(await file.text()),
    );
    if (
      !file.etag ||
      data.ownerId !== ownerId ||
      typeof data.revision !== "string" ||
      !data.revision ||
      !Array.isArray(data.people) ||
      !Array.isArray(data.vendors)
    )
      throw Error("Invalid team directory");
  }
  await linkLegacyOwners(env.WORKSHOP_DB, data);
  return { key, etag: file?.etag ?? null, data };
}

export async function saveDirectory(env, { key, etag, data }) {
  data.revision = crypto.randomUUID();
  const saved = await env.PHOTOS.put(key, JSON.stringify(data), {
    onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: "*" },
    httpMetadata: { contentType: "application/json" },
  });
  if (!saved) throw staleDirectory();
}

function publicEntry({ id, name, aliases, archived }) {
  return { id, name, aliases, archived };
}

// Always allow-list fields explicitly. Secret material must never appear in
// directory responses, even when an owner is signed in.
export function publicDirectory({ revision, ownerPersonId, people, vendors }) {
  return {
    revision,
    ownerPersonId,
    people: people.map((person) => {
      const entry = publicEntry(person);
      if (person.transferredTo) {
        entry.transferredTo = person.transferredTo;
        entry.transferredAt = person.transferredAt;
      }
      if (typeof person.position === "string" && person.position)
        entry.position = person.position;
      if (person.departments?.length) entry.departments = person.departments;
      if (person.credentials) {
        entry.email = person.credentials.email;
        entry.access = "active";
      } else if (person.invite) {
        entry.email = person.invite.email;
        entry.access = "invited";
        entry.expiresAt = person.invite.expiresAt;
      }
      return entry;
    }),
    vendors: vendors.map(publicEntry),
  };
}

export async function readDirectory(env, ownerId) {
  try {
    return publicDirectory((await loadDirectory(env, ownerId)).data);
  } catch (error) {
    if (error.status === 409) throw staleDirectory();
    // Manufacturing command errors can be returned to a browser. Keep raw
    // storage and JSON parser diagnostics inside this boundary.
    throw new TeamError(
      503,
      "The team directory is temporarily unavailable. Please retry.",
    );
  }
}
