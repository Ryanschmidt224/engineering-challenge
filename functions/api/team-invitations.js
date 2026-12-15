import {
  activeTeamOwner,
  emailKey,
  equal,
  taskCredentials,
  userKey,
  validEmail,
  validPassword,
} from "./accounts.js";
import { loadDirectory, saveDirectory, TeamError } from "./team-directory.js";

const emailConflict = () =>
  new TeamError(
    409,
    "This email is already associated with another account or invitation.",
  );
const invalidInvite = () =>
  new TeamError(
    400,
    "This invitation is invalid or expired. Ask the owner for a new link.",
  );

async function readRecord(env, key) {
  const file = await env.PHOTOS.get(key);
  return file && JSON.parse(await file.text());
}

// The global email and user indexes are immutable. A failed or contested
// activation may leave a reserved index for a retry, but never a live login.
// Never bind a task identity to a pre-existing ordinary member or admin.
async function reserve(env, key, candidate) {
  const saved = await env.PHOTOS.put(key, JSON.stringify(candidate), {
    onlyIf: { etagDoesNotMatch: "*" },
    httpMetadata: { contentType: "application/json" },
  });
  if (saved) return candidate;
  const existing = await readRecord(env, key);
  if (!existing) throw Error("Failed account reservation");
  return existing;
}

async function taskAccount(env, taskOwnerId, personId, email, create) {
  const indexKey = await emailKey(email);
  const binding = { taskOwnerId, personId };
  let index = await readRecord(env, indexKey);
  if (!index && !create) return null;
  if (!index)
    index = await reserve(env, indexKey, {
      id: "u" + crypto.randomUUID().replaceAll("-", ""),
      ...binding,
    });
  if (
    index.taskOwnerId !== taskOwnerId ||
    index.personId !== personId ||
    !/^u[a-f0-9]{32}$/.test(index.id)
  )
    throw emailConflict();

  const id = index.id;
  const key = userKey(id);
  let account = await readRecord(env, key);
  if (!account && !create) return null;
  if (!account)
    account = await reserve(env, key, {
      id,
      email,
      role: "member",
      ...binding,
    });
  if (
    account.disabled ||
    account.role !== "member" ||
    account.id !== id ||
    account.taskOwnerId !== taskOwnerId ||
    account.personId !== personId ||
    account.email !== email
  )
    throw emailConflict();
  return id;
}

async function digest(token) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

export async function issueInvite(env, data, person, address, origin) {
  const email = typeof address === "string" ? address.toLowerCase().trim() : "";
  if (!validEmail(email))
    throw new TeamError(400, "Enter a valid email address.");
  if (
    data.people.some(
      (p) =>
        p.id !== person.id &&
        (p.credentials?.email === email || p.invite?.email === email),
    )
  )
    throw emailConflict();
  await taskAccount(env, data.ownerId, person.id, email, false);

  // Only the digest is persisted. The original secret is returned once, in
  // a fragment that browsers do not send with the page request.
  const secret = (crypto.randomUUID() + crypto.randomUUID()).replaceAll(
    "-",
    "",
  );
  const token = [data.ownerId, person.id, secret].join(".");
  delete person.credentials;
  person.invite = {
    email,
    digest: await digest(token),
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
  };
  return { inviteUrl: origin + "/tasks.html#invite=" + token };
}

export async function activate(env, { token, password }) {
  if (!validPassword(password))
    throw new TeamError(400, "Enter a password between 12 and 256 characters.");
  if (
    typeof token !== "string" ||
    !/^u[a-f0-9]{32}\.[a-f0-9-]{36}\.[a-f0-9]{64}$/.test(token)
  )
    throw invalidInvite();
  const [ownerId, personId] = token.split(".");
  const current = await loadDirectory(env, ownerId);
  const person = current.data.people.find((p) => p.id === personId);
  const invite = person?.invite;
  if (
    !invite ||
    person.archived ||
    current.data.ownerPersonId === personId ||
    !(Date.parse(invite.expiresAt) > Date.now()) ||
    !equal(invite.digest, await digest(token)) ||
    !(await activeTeamOwner(env, ownerId))
  )
    throw invalidInvite();
  const { email } = invite;
  const userId = await taskAccount(env, ownerId, personId, email, true);
  person.credentials = { userId, email, ...(await taskCredentials(password)) };
  delete person.invite;
  await saveDirectory(env, current);
  return { ok: true, email };
}
