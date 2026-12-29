import { jobDrawings, checkDrawings } from "./supplier-drawings.js";
import { privateJson } from "./http.js";
import { taskIdentity } from "./team.js";
import { workspaceFeatures } from "./workspace-features.js";
import { readBounded } from "./project-engine-files.js";
import { uuid, statement } from "./project-state.js";
import { loadInventory, commitInventory } from "./inventory-store.js";
import { drawingCatalog } from "./vendor-files.js";
import { invalidLink, reject } from "./vendor-store.js";
import { outsideSteps } from "./rfq-sources.js";
import { rfqDownload } from "./rfq-files.js";
import { changeRfq, invited, rfqDigest, supplierView } from "./rfq.js";

const json = (data, status = 200) =>
  privateJson(data, status, { "referrer-policy": "no-referrer" });

export async function handleRfq(request, env) {
  try {
    const { searchParams: p } = new URL(request.url);
    if (request.method !== "GET")
      reject(405, "Use GET for RFQ files and operations.");
    const identity = await taskIdentity(request, env);
    if (!identity?.admin) reject(401, "Owner sign-in required.");
    const db = env.WORKSHOP_DB;
    const features = await workspaceFeatures(db);
    if (!features.purchasing)
      reject(409, "Enable purchasing to manage requests.");
    if (p.has("catalog")) {
      const manifest = await jobDrawings(
        db,
        identity.ownerId,
        p.get("workOrder"),
      );
      return json({
        catalog: await drawingCatalog(env, identity.ownerId, manifest),
        restricted: !!manifest,
      });
    }
    if (p.has("operations")) {
      if (!features.production)
        reject(409, "Turn on production management first.");
      const state = await loadInventory(db, identity.ownerId, "workflow");
      return json({ candidates: await outsideSteps(db, identity, state) });
    }
    if (p.has("file") && uuid(p.get("rfqId"))) {
      const state = await loadInventory(db, identity.ownerId, "sourcing");
      const q = state.rfqs.find((r) => r.id === p.get("rfqId"));
      if (q) return await rfqDownload(env, q, p);
    }
    reject(404, "File unavailable.");
  } catch (error) {
    if ([400, 401, 403, 404, 405, 409, 413].includes(error.status))
      return json({ error: error.message }, error.status);
    return json({ error: "Could not load the requested RFQ data." }, 503);
  }
}
async function vendorCommand(request, link) {
  if (
    !/^application\/json(?:\s*;|$)/i.test(
      request.headers.get("content-type") || "",
    )
  )
    reject(400, "JSON required.");
  let body;
  try {
    const raw = await readBounded(request, 256000);
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch (e) {
    reject(e.status === 413 ? 413 : 400, "Invalid supplier response.");
  }
  if (
    !["message", "offer"].includes(body?.task) ||
    !uuid(body.operationId) ||
    !uuid(body.expectedRevision)
  )
    reject(400, "Provide the current invitation and a valid response.");
  // Explicitly construct the command. A submitted body never supplies a
  // vendor ID, a routing decision or an operation on the owner's inventory.
  const {
    operationId,
    expectedRevision,
    task,
    attachment,
    text,
    terms,
    leadDays,
    unitCents,
  } = body;
  return {
    action: "rfq",
    rfqId: link.id,
    operationId,
    expectedRevision,
    task,
    attachment: attachment ?? null,
    ...(task === "message"
      ? { text: text ?? "" }
      : {
          terms: terms ?? "",
          leadDays: leadDays ?? null,
          unitCents: unitCents ?? null,
        }),
  };
}
async function lookup(db, id, hash) {
  const row = await statement(
    db,
    `SELECT r.owner_id,r.payload,h.revision FROM inventory_routes r
 JOIN inventory_heads h ON r.owner_id=h.owner_id WHERE r.kind='batches' AND r.id=? AND json_extract(r.payload,'$.recordType')='vendorRequest'`,
    id,
  ).first();
  if (!row) invalidLink();
  const q = JSON.parse(row.payload);
  const v = invited(q, hash);
  if (!v) invalidLink();
  return { ownerId: row.owner_id, q, v, revision: row.revision };
}

export async function handleRfqPortal(request, env) {
  try {
    const url = new URL(request.url);
    if (!["GET", "POST"].includes(request.method))
      reject(405, "Method not allowed.");
    if (
      request.method === "POST" &&
      request.headers.get("origin") !== url.origin
    )
      reject(403, "Invalid request origin.");
    const auth = /^Bearer ([0-9a-f-]{36})\.([0-9a-f]{64})$/.exec(
      request.headers.get("authorization") || "",
    );
    if (!auth || !uuid(auth[1])) invalidLink();
    const [, id, token] = auth;
    const db = env.WORKSHOP_DB;
    if (!(await workspaceFeatures(db)).purchasing) invalidLink();
    const hash = await rfqDigest(id, token);
    let ctx = await lookup(db, id, hash);
    if (request.method === "POST") {
      const link = { id, hash };
      const identity = {
        ownerId: ctx.ownerId,
        userId: "rfq/" + id + "/" + hash,
        rfqLink: link,
      };
      const command = await vendorCommand(request, link);
      await commitInventory(
        db,
        identity,
        command,
        (state, cmd, now, revisions, features) =>
          changeRfq(env, identity, state, cmd, { features }, now, revisions),
      );
      ctx = await lookup(db, id, hash);
    } else if (url.searchParams.has("file")) {
      const file = ctx.q.files.find(
        (f) => f.fileId === url.searchParams.get("file"),
      );
      if (file && !file.model && ctx.q.workOrderId)
        checkDrawings(
          await jobDrawings(db, ctx.ownerId, ctx.q.workOrderId),
          [file],
          ctx.q.revision,
        );
      return await rfqDownload(env, ctx.q, url.searchParams, ctx.v);
    }
    return json({ ...supplierView(ctx.q, ctx.v), revision: ctx.revision });
  } catch (error) {
    // Internal ledger failures may contain private identifiers or messages.
    // Only show the supplier errors that relate to this invitation.
    const messages = {
      400: "Check your response, price, lead days and optional PDF (up to 128 KB).",
      401: "Invitation unavailable or expired. Ask the buyer for a new link.",
      403: "Request denied.",
      404: "File unavailable.",
      405: "Method not allowed.",
      409: "The request changed or is closed. Refresh before replying.",
      413: "Response too large.",
    };
    if (Object.hasOwn(messages, error.status))
      return json({ error: messages[error.status] }, error.status);
    return json({ error: "Invitation temporarily unavailable." }, 503);
  }
}
