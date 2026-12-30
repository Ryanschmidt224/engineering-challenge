import { privateJson as json } from "./http.js";
import { workspaceFeatures } from "./workspace-features.js";
import { savePersonEdit } from "./person-handoff.js";
import {
  departmentKey,
  departmentName,
} from "../../assets/manufacturing/departments.js";
import { accountSession } from "./accounts.js";
import { businessAccess, departmentDenied } from "./business-access.js";
import { activate, issueInvite } from "./team-invitations.js";
import {
  loadDirectory,
  publicDirectory,
  readDirectory,
  saveDirectory,
  staleDirectory,
  TeamError,
} from "./team-directory.js";

export { readDirectory };

export async function taskIdentity(request, env) {
  const session = await accountSession(request, env);
  if (!session) return null;
  const { user, team } = session;
  if (user.role === "admin") {
    const directory = await readDirectory(env, user.id);
    return {
      ownerId: user.id,
      personId: directory.ownerPersonId,
      admin: true,
      directory,
      userId: user.id,
    };
  }
  return team ? { ...team, admin: false, userId: user.id } : null;
}

// The activation endpoint accepts requests without a session. Bound the
// actual stream, including requests without a declared Content-Length.
async function readBody(request) {
  const reader = request.body?.getReader();
  if (!reader) throw new TeamError(400, "Missing request body");
  const bytes = new Uint8Array(8192);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > bytes.length) {
        await reader.cancel();
        throw new TeamError(413, "Request too large");
      }
      bytes.set(value, size);
      size += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  try {
    const body = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)),
    );
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {}
  throw new TeamError(400, "Invalid request");
}

export async function handleTeam(request, env) {
  const { pathname, origin } = new URL(request.url);
  const activation = pathname === "/api/team/activate";
  if (!activation && pathname !== "/api/team")
    return json({ error: "Not found" }, 404);
  if (request.method !== "POST" && (activation || request.method !== "GET"))
    return json({ error: "Method not allowed" }, 405);
  if (request.method === "POST" && request.headers.get("origin") !== origin)
    return json({ error: "Invalid request origin" }, 403);
  try {
    if (!env.PHOTOS || !env.admin_password)
      throw Error("Account storage unavailable");
    const access = activation ? null : await businessAccess(request, env);
    if (!activation && !access)
      return json({ error: "Owner sign-in required" }, 401);
    if (request.method === "GET")
      return json(
        access.admin
          ? await readDirectory(env, access.ownerId)
          : staffDirectory(access.directory),
      );
    const body = await readBody(request);
    if (
      !activation &&
      !access.admin &&
      !(
        body.kind === "vendors" &&
        access.can("Purchasing") &&
        ["add", "rename", "archive", "restore"].includes(body.action)
      )
    )
      return departmentDenied();
    const features = await workspaceFeatures(env.WORKSHOP_DB);
    const vendors = !activation && body.kind === "vendors";
    if (vendors ? !features.purchasing : !features.team)
      throw new TeamError(
        409,
        vendors
          ? "Purchasing is off in Website settings."
          : "Team management is off in Website settings.",
      );
    if (activation) return json(await activate(env, body));
    const current = await loadDirectory(env, access.ownerId);
    if (body.expectedRevision !== current.data.revision) throw staleDirectory();
    const linked =
      (body.kind ?? "people") === "people" &&
      ["add", "restore", "rename", "archive", "setOwner"].includes(body.action);
    const prior = linked && structuredClone(current.data);
    const result = await editDirectory(current.data, body, env, origin);
    if (linked) await savePersonEdit(env, current, prior, body);
    else await saveDirectory(env, current);
    const directory = publicDirectory(current.data);
    return json({
      ...(access.admin ? directory : staffDirectory(directory)),
      ...result,
    });
  } catch (error) {
    if (error instanceof TeamError || [400, 409].includes(error.status))
      return json({ error: error.message }, error.status);
    return json(
      { error: "The team directory is temporarily unavailable. Please retry." },
      503,
    );
  }
}

const normalized = (name) => name.normalize("NFKC").toLowerCase();

function newName(entries, candidate, kind, previousId) {
  const limit = kind === "people" ? 80 : 180;
  if (typeof candidate !== "string" || /[\x00-\x1f\x7f]/.test(candidate))
    throw new TeamError(400, "Choose a valid name.");
  const name = candidate.trim().replace(/\s+/g, " ");
  if (!name || name.length > limit)
    throw new TeamError(
      400,
      "Choose a name between 1 and " + limit + " characters.",
    );
  if (
    entries.some(
      (entry) =>
        entry.id !== previousId &&
        [entry.name, ...entry.aliases].some(
          (value) => normalized(value) === normalized(name),
        ),
    )
  )
    throw new TeamError(
      409,
      "That name is already in use or reserved by an earlier assignment.",
    );
  return name;
}

function revoke(person) {
  delete person.invite;
  delete person.credentials;
}

async function editDirectory(data, body, env, origin) {
  const { action, id, kind = "people" } = body;
  if (kind !== "people" && kind !== "vendors")
    throw new TeamError(400, "Choose people or vendors.");
  const entries = data[kind];
  if (action === "add") {
    const name = newName(entries, body.name, kind);
    const addedId = crypto.randomUUID();
    entries.push({ id: addedId, name, aliases: [], archived: false });
    return { addedId };
  }
  if (kind !== "people" && ["invite", "revoke", "setOwner"].includes(action))
    throw new TeamError(400, "Only internal people can have sign-in access.");
  if (action === "setOwner" && id === null) {
    data.ownerPersonId = null;
    return;
  }
  const entry = entries.find((p) => p.id === id);
  if (!entry) throw new TeamError(404, "This team entry could not be found.");
  if (entry.archived && action !== "restore")
    throw new TeamError(409, "Restore this entry before editing it.");
  switch (action) {
    case "position": {
      if (
        kind !== "people" ||
        typeof body.position !== "string" ||
        /[\x00-\x1f\x7f]/.test(body.position)
      )
        throw new TeamError(400, "Enter a valid position for a person.");
      const position = body.position.trim().replace(/\s+/g, " ");
      if (position.length > 120)
        throw new TeamError(400, "Use up to 120 characters for the position.");
      if (position) entry.position = position;
      else delete entry.position;
      break;
    }
    case "departments": {
      if (
        kind !== "people" ||
        !Array.isArray(body.departments) ||
        body.departments.length > 30
      )
        throw new TeamError(400, "Choose up to 30 departments for a person.");
      const names = new Map();
      try {
        for (const value of body.departments) {
          const name = departmentName(value);
          if (name) names.set(departmentKey(name), name);
        }
      } catch (e) {
        throw new TeamError(400, e.message);
      }
      entry.departments = [...names.values()];
      break;
    }
    case "rename": {
      const name = newName(entries, body.name, kind, id);
      entry.aliases = [...entry.aliases, entry.name].filter(
        (alias) => normalized(alias) !== normalized(name),
      );
      entry.name = name;
      break;
    }
    case "archive":
      if (data.ownerPersonId === id)
        throw new TeamError(
          409,
          "Change the owner assignment before archiving this person.",
        );
      revoke(entry);
      entry.archived = true;
      break;
    case "restore":
      entry.archived = false;
      break;
    case "setOwner":
      if (entry.credentials || entry.invite)
        throw new TeamError(
          409,
          "Revoke this person's sign-in access before assigning the owner.",
        );
      data.ownerPersonId = id;
      break;
    case "invite":
      if (data.ownerPersonId === id)
        throw new TeamError(409, "The owner already has sign-in access.");
      return issueInvite(env, data, entry, body.email, origin);
    case "revoke":
      revoke(entry);
      break;
    default:
      throw new TeamError(400, "Unknown team action.");
  }
}

// People and assignments are shared. Invitation status and sign-in addresses
// belong to account administration, even on a vendor directory update.
function staffDirectory(directory) {
  return {
    ...directory,
    people: directory.people.map(
      ({ id, name, aliases, archived, departments, position }) => ({
        id,
        name,
        aliases,
        archived,
        departments,
        position,
      }),
    ),
  };
}
