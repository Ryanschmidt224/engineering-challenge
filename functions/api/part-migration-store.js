// Parts organization lives in R2 and engineering identities live in D1.
// Stage both views under one ETag. A reader on either side of the D1 switch
// sees a complete list. A retry can always recover the reviewed source.
export const emptyLists = () => ({
  collections: [],
  pinned: [],
  commonStock: [],
});
export const listsKey = (account) => "part-organization/" + account + ".json";

export async function isPartsOwner(db, ownerId) {
  return !!(await db
    .prepare("SELECT 1 FROM engine_parts_owners WHERE owner_id=?")
    .bind(ownerId)
    .first());
}

// The organization endpoint can be called before the first engine read.
export async function hasPartsOwners(db) {
  return (
    !!db &&
    !!(await db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='engine_parts_owners'",
      )
      .first())
  );
}

export async function readLists(obj, db, account) {
  if (!obj) return { data: emptyLists(), revision: null };
  const value = await obj.json();
  if (value?.stage !== "parts-v1")
    return {
      data: value,
      revision: obj.etag,
      sourceAt: obj.uploaded?.toISOString(),
    };
  if (await isPartsOwner(db, account))
    return { data: value.after, revision: obj.etag };
  // The old view gets a different client revision. Its PUT must first
  // invalidate a pending admission, even if the R2 object is unchanged.
  return {
    data: value.before,
    revision: "pending_" + obj.etag,
    pending: true,
    sourceRevision: value.sourceRevision,
    sourceAt: value.sourceAt,
  };
}

export async function claim(db, ownerId, attempt) {
  const result = await db
    .prepare(
      `
    INSERT INTO engine_parts_preparations(owner_id,attempt)
    SELECT ?,? WHERE NOT EXISTS(SELECT 1 FROM engine_parts_owners WHERE owner_id=?)
    ON CONFLICT(owner_id) DO UPDATE SET attempt=excluded.attempt
  `,
    )
    .bind(ownerId, attempt, ownerId)
    .run();
  return result.meta.changes === 1;
}

export async function stageLists(db, bucket, account, source, next, attempt) {
  if (!(await claim(db, account, attempt))) return false;
  const sourceRevision = source.pending
    ? source.sourceRevision
    : source.revision;
  const staged = await bucket.put(
    listsKey(account),
    JSON.stringify({
      stage: "parts-v1",
      attempt,
      sourceRevision,
      sourceAt: source.sourceAt,
      before: source.data,
      after: next,
    }),
    {
      onlyIf:
        source.revision === null
          ? { etagDoesNotMatch: "*" }
          : {
              etagMatches: source.pending
                ? source.revision.slice("pending_".length)
                : source.revision,
            },
      httpMetadata: { contentType: "application/json" },
    },
  );
  return !!staged;
}
