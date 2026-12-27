import { privateJson as json } from "./http.js";
import { readBounded } from "./project-engine-files.js";
import {
  projectEngineSchemaReady,
  PROJECT_ENGINE_SCHEMA_VERSION,
} from "./project-engine-migrations.js";
import { sha256 } from "./project-command.js";
import { listsKey, readLists, stageLists } from "./part-migration-store.js";
import { buildPartsReview, admitParts } from "./part-migration-review.js";
export { isPartsOwner } from "./part-migration-store.js";

const conflict = () =>
  json(
    {
      error:
        "The parts or collections changed. Reload and review the move again.",
    },
    409,
  );
async function receipt(db, id) {
  const saved = await db
    .prepare(
      "SELECT migrated_at,report FROM engine_parts_owners WHERE owner_id=?",
    )
    .bind(id)
    .first();
  if (!saved) return null;
  const report = JSON.parse(saved.report);
  return json({
    migrated: true,
    migratedAt: saved.migrated_at,
    revision: report.revision,
    report,
  });
}
export async function partMigration(request, env, owner) {
  const db = env.WORKSHOP_DB,
    bucket = env.PHOTOS,
    id = owner?.id;
  if (!id || owner.role !== "admin")
    return json({ error: "Owner sign-in required." }, 401);
  if (!["GET", "POST"].includes(request.method))
    return json({ error: "Method not allowed." }, 405);
  const write = request.method === "POST";
  let revision;
  if (write) {
    if (request.headers.get("origin") !== new URL(request.url).origin)
      return json({ error: "Use a same-site request." }, 403);
    if (
      !/^application\/json(?:\s*;|$)/i.test(
        request.headers.get("content-type") || "",
      )
    )
      return json({ error: "Use a JSON request." }, 415);
    try {
      const body = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(
          await readBounded(request, 1024),
        ),
      );
      if (
        typeof body.revision !== "string" ||
        !/^[a-f0-9]{64}$/.test(body.revision) ||
        Object.keys(body).length !== 1
      )
        throw Error();
      revision = body.revision;
    } catch (error) {
      return json(
        { error: "Review the current parts list before continuing." },
        error.status === 413 ? 413 : 400,
      );
    }
  }
  try {
    if (!(await projectEngineSchemaReady(db)))
      return json(
        { error: "Open Parts first, then reload to review the move." },
        409,
      );
    const prior = await receipt(db, id);
    if (prior) return prior;
    const source = await readLists(await bucket.get(listsKey(id)), db, id);
    const { report, next, versions } = await buildPartsReview(db, id, source);
    // Include the authenticated owner, the complete engineering version set and
    // the reviewed list revision. Never take identities or counts from a client.
    const digest = await sha256(
      JSON.stringify([
        id,
        PROJECT_ENGINE_SCHEMA_VERSION,
        versions,
        source.pending ? source.sourceRevision : source.revision,
        report,
      ]),
    );
    // A second tab may have switched the account while this request read
    // R2 and calculated the preview. Return its receipt, never a fresh review
    // based on the already-converted lists.
    if (!write || revision !== digest) {
      const committed = await receipt(db, id);
      if (committed) return committed;
      if (write) return conflict();
      return json({
        migrated: false,
        migratedAt: null,
        revision: digest,
        report,
      });
    }
    if (report.blocked) return json({ error: report.blocked }, 409);
    const attempt = crypto.randomUUID();
    if (await stageLists(db, bucket, id, source, next, attempt)) {
      await admitParts(db, id, attempt, versions, {
        ...report,
        revision: digest,
      });
    }
    return (await receipt(db, id)) || conflict();
  } catch (error) {
    return json(
      {
        error:
          "The move could not be verified. Reload Parts and retry. Your originals are preserved.",
      },
      503,
    );
  }
}
