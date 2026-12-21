// Keep membership and credentials private in the existing conditional R2
// directory. D1 records only an opaque receipt alongside the duty updates.
// A read can recover the committed version even if the final R2 put failed.
const schema = `CREATE TABLE IF NOT EXISTS team_directory_commits (
 owner_id TEXT NOT NULL, revision TEXT NOT NULL,
 applied INTEGER NOT NULL CHECK(applied IN (0,1)),
 PRIMARY KEY(owner_id, revision)
)`;

const put = (env, key, etag, data) =>
  env.PHOTOS.put(key, JSON.stringify(data), {
    onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: "*" },
    httpMetadata: { contentType: "application/json" },
  });

async function outcome(db, ownerId, revision, abort = false) {
  if (abort)
    await db
      .prepare(
        "INSERT OR IGNORE INTO team_directory_commits(owner_id,revision,applied) VALUES(?,?,0)",
      )
      .bind(ownerId, revision)
      .run();
  return (
    await db
      .prepare(
        "SELECT applied FROM team_directory_commits WHERE owner_id=? AND revision=?",
      )
      .bind(ownerId, revision)
      .first()
  )?.applied;
}

export async function resolvedVersion(db, stored) {
  if (!stored.pendingChange) return stored;
  const {
    pendingChange: { next, started },
    ...prior
  } = stored;
  if (
    !next?.revision ||
    next.ownerId !== prior.ownerId ||
    !Number.isFinite(started)
  )
    throw Error("Invalid pending directory.");
  // Never allow a timed-out writer to commit late after exposing the old data.
  const applied = await outcome(
    db,
    prior.ownerId,
    next.revision,
    Date.now() - started > 120000,
  );
  if (applied === undefined)
    throw Object.assign(
      Error("A transfer is in progress. Try again in a moment."),
      { status: 409 },
    );
  return applied ? next : prior;
}

export async function commitDirectory(env, current, prior, { guards, writes }) {
  const { key, etag, data } = current;
  const db = env.WORKSHOP_DB;
  const revision = (data.revision = crypto.randomUUID());
  const condition = guards.map((g) => "(" + g.sql + ")").join(" AND ") || "1";
  const values = guards.flatMap((g) => g.values || []);
  await db.prepare(schema).run();
  // The CHECK rejects the entire batch if any version has changed since the
  // transfer was prepared. Conditions run once, before all role writes.
  const gate = db
    .prepare(
      `INSERT INTO team_directory_commits(owner_id,revision,applied)
 SELECT ?,?,CASE WHEN ${condition} THEN 1 ELSE -1 END`,
    )
    .bind(data.ownerId, revision, ...values);
  const held = await put(env, key, etag, {
    ...prior,
    pendingChange: { next: data, started: Date.now() },
  });
  if (!held) return false;
  let applied;
  try {
    await db.batch([gate, ...writes]);
    applied = true;
  } catch (error) {
    applied = !!(await outcome(db, data.ownerId, revision, true));
    if (!applied && !/constraint|CHECK failed/i.test(error.message))
      console.warn("Team assignment batch could not be saved.");
  }
  // Another valid edit may have finalized this same decision. Never overwrite it.
  await put(env, key, held.etag, applied ? data : prior).catch(() => {});
  return applied;
}
