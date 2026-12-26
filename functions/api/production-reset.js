// Temporary owner maintenance. No automatic migration, no arbitrary table or owner input.
import { accountUser } from "./accounts.js";
import { commitDirectory } from "./directory-commit.js";
import { loadDirectory } from "./team-directory.js";
import { sha256 } from "./project-command.js";
import { automaticSiteBackup } from "./site-auto-backups.js";
import { resetInventory } from "./production-reset-inventory.js";
import { resetProjects } from "./production-reset-projects.js";

const changed = () =>
  Object.assign(Error("Records changed. Review the counts again."), {
    status: 409,
  });
export async function productionReset(env, ownerId, input = null) {
  const db = env.WORKSHOP_DB;
  const [directory, projects, stock, settings] = await Promise.all([
    loadDirectory(env, ownerId),
    resetProjects(db, ownerId),
    resetInventory(db, ownerId),
    db
      .prepare("SELECT revision FROM website_settings WHERE id='global'")
      .first(),
  ]);
  const counts = {
    ...projects.counts,
    ...stock.counts,
    people: directory.data.people.length,
    vendors: directory.data.vendors.length,
  };
  const guards = [projects, stock].map(({ guard, values }) => ({
    sql: guard,
    values,
  }));
  guards.push({
    sql: "EXISTS(SELECT 1 FROM website_settings WHERE id='global' AND revision=?)",
    values: [settings.revision],
  });
  const token = await sha256(
    JSON.stringify([ownerId, directory.data.revision, guards, counts]),
  );
  if (!input) return { counts, token };
  if (input.confirmation !== "RESET PRODUCTION" || input.token !== token)
    throw changed();

  // Retain a new, fully read-back whole-site copy, including the prior R2
  // directory. Refuse to proceed on a pending, skipped or failed backup.
  const backup = await automaticSiteBackup(env);
  if (backup.state !== "saved" || !backup.bytes) throw changed();
  const prior = directory.data;
  directory.data = { ...prior, vendors: [] };
  const statements = [
    ...projects.statements,
    ...stock.statements,
    [
      "UPDATE website_settings SET value=json_remove(value,'$.operationFields','$.manufacturingBatches','$.manufacturingDisplay'),revision=? WHERE id='global'",
      crypto.randomUUID(),
    ],
  ];
  // The same atomic revision gate as a personnel handoff. The directory
  // becomes visible only if every D1 statement in the batch committed.
  const writes = statements.map(([sql, ...args]) =>
    args.length ? db.prepare(sql).bind(...args) : db.prepare(sql),
  );
  if (!(await commitDirectory(env, directory, prior, { guards, writes })))
    throw changed();
  return { counts, backupBytes: backup.bytes, completed: true };
}

export async function handleProductionReset(request, env) {
  const reply = (body, status = 200) =>
    Response.json(body, {
      status,
      headers: {
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    });
  const user = await accountUser(request, env);
  if (user?.role !== "admin" || !user.id)
    return reply({ error: "Owner sign-in required." }, 401);
  if (!["GET", "POST"].includes(request.method))
    return reply({ error: "Method not allowed." }, 405);
  let input = null;
  if (request.method === "POST") {
    if (
      request.headers.get("origin") !== new URL(request.url).origin ||
      request.headers.get("content-type") !== "application/json"
    )
      return reply({ error: "Invalid request." }, 403);
    const raw = await request.text();
    if (raw.length > 512) return reply({ error: "Invalid request." }, 413);
    try {
      input = JSON.parse(raw);
    } catch {}
    if (!input?.token || input.confirmation !== "RESET PRODUCTION")
      return reply({ error: "Review the reset first." }, 400);
  }
  try {
    return reply(await productionReset(env, user.id, input));
  } catch (error) {
    if (error.status === 409) return reply({ error: changed().message }, 409);
    return reply(
      {
        error:
          "Reset not confirmed. Check backup status and review counts before continuing.",
      },
      503,
    );
  }
}
