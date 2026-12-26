import { sha256 } from "./project-command.js";
import { statement } from "./project-state.js";
import { closedJob, jobSummary, textOnlyJob } from "./work-order-history.js";

// One immutable compressed volume per owner and closing month, split for
// large months. Bound both the D1 read and decompression in the Worker.
// A later service event stays in the ledger, outside these frozen fields.
const maxBytes = 4 * 1024 * 1024;
const limit = 128;
const encode = (text) => new TextEncoder().encode(text);
const monthOf = (job) => (job.completedAt || job.cancelledAt).slice(0, 7);
const keyFor = async (owner, month, digest) =>
  "work-order-history/v1/" +
  (await sha256(owner)) +
  "/" +
  month +
  "/" +
  digest +
  ".json.gz";

async function unpack(bucket, owner, month, digest) {
  if (!/^[a-f0-9]{64}$/.test(digest) || !/^\d{4}-\d{2}$/.test(month))
    throw Error("Invalid work order reference.");
  const file = await bucket.get(await keyFor(owner, month, digest));
  if (!file || file.size > maxBytes + 65536)
    throw Error("Missing work order archive.");
  const reader = file.body
    .pipeThrough(new DecompressionStream("gzip"))
    .getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0,
    raw = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw Error("Oversized work order archive.");
    }
    raw += decoder.decode(value, { stream: true });
  }
  raw += decoder.decode();
  if ((await sha256(raw)) !== digest)
    throw Error("Invalid work order archive.");
  const volume = JSON.parse(raw);
  if (volume.version !== 1 || volume.owner !== owner || volume.month !== month)
    throw Error("Work order archive mismatch.");
  return volume.jobs;
}

// A request supplies only the job ID. The authenticated owner's D1 row
// determines the private object and the exact entry within it.
export async function loadJobHistory(bucket, owner, job) {
  if (!closedJob(job)) return job;
  if (!job.historyVolume) return textOnlyJob(structuredClone(job));
  try {
    const jobs = await unpack(bucket, owner, monthOf(job), job.historyVolume);
    const record = jobs.find((entry) => entry.id === job.id);
    if (
      !record ||
      record.operations.length !== job.operations.length ||
      record.operations.some((op, i) => op.id !== job.operations[i].id)
    )
      throw Error("Wrong archive member.");
    const full = { ...job, ...record };
    delete full.historySummary;
    return textOnlyJob(full);
  } catch {
    // Never substitute today's part or issue an incomplete copy of a job.
    throw Object.assign(
      Error(
        "This work order’s history could not be verified. Try again before using its instructions.",
      ),
      { status: 503, historyUnavailable: true },
    );
  }
}

const eligible = `kind='batches' AND json_extract(payload,'$.recordType')='workOrder'
  AND json_type(payload,'$.historyNotes')='object'
  AND json_extract(payload,'$.historyVolume') IS NULL`;
const closedAt =
  "coalesce(nullif(json_extract(payload,'$.completedAt'),''),nullif(json_extract(payload,'$.cancelledAt'),''))";

// Archive only snapshots captured by the new close path. We cannot recover
// the text of old live notes reliably, so do not invent it for older orders.
export async function archiveClosedOrders(env, date) {
  const db = env.WORKSHOP_DB,
    bucket = env.PHOTOS;
  if (
    !db ||
    !bucket ||
    !(await db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='inventory_routes'",
      )
      .first())
  )
    return 0;
  const cutoff = date.toISOString().slice(0, 7);
  const first = await statement(
    db,
    `SELECT owner_id,substr(${closedAt},1,7) AS month FROM inventory_routes
      WHERE ${eligible} AND substr(${closedAt},1,7) < ? ORDER BY month,owner_id LIMIT 1`,
    cutoff,
  ).first();
  if (!first) return 0;
  const { owner_id: owner, month } = first;
  const rows = (
    await statement(
      db,
      `SELECT id,length(CAST(payload AS BLOB)) AS bytes FROM inventory_routes
      WHERE owner_id=? AND ${eligible} AND substr(${closedAt},1,7)=? ORDER BY id LIMIT ?`,
      owner,
      month,
      limit,
    ).all()
  ).results;
  const ids = [];
  let bytes = 1024;
  for (const row of rows) {
    bytes += row.bytes + 64;
    if (bytes > maxBytes) break;
    ids.push(row.id);
  }
  if (!ids.length) return 0;
  const originals = (
    await statement(
      db,
      `SELECT id,payload FROM inventory_routes WHERE owner_id=? AND ${eligible}
      AND id IN (SELECT value FROM json_each(?)) ORDER BY id`,
      owner,
      JSON.stringify(ids),
    ).all()
  ).results;
  if (!originals.length) return 0;
  const orders = originals.map(({ payload }) =>
    textOnlyJob(JSON.parse(payload)),
  );
  const jobs = orders.map(
    ({ id, operations, templates, historyNotes, releaseFiles }) => ({
      id,
      operations,
      templates,
      historyNotes,
      releaseFiles,
    }),
  );
  const raw = JSON.stringify({ version: 1, owner, month, jobs });
  const data = encode(raw);
  if (data.length > maxBytes)
    throw Error("Work order volume exceeds its limit.");
  const digest = await sha256(raw);
  const zipped = await new Response(
    new Response(data).body.pipeThrough(new CompressionStream("gzip")),
  ).arrayBuffer();
  const key = await keyFor(owner, month, digest);
  await bucket.put(key, zipped, {
    onlyIf: { etagDoesNotMatch: "*" },
    httpMetadata: { contentType: "application/gzip" },
  });
  // A successful put alone is insufficient. Verify a complete round trip,
  // then replace only rows that still match what we read. Retrying the same
  // volume after a crash reuses its key. No archive is overwritten or pruned.
  await unpack(bucket, owner, month, digest);
  const writes = orders.map((job, i) =>
    statement(
      db,
      "UPDATE inventory_routes SET payload=? WHERE owner_id=? AND kind='batches' AND id=? AND payload=?",
      JSON.stringify({ ...jobSummary(job), historyVolume: digest }),
      owner,
      job.id,
      originals[i].payload,
    ),
  );
  const results = await db.batch(writes);
  return results.reduce((sum, row) => sum + (row.meta?.changes || 0), 0);
}
