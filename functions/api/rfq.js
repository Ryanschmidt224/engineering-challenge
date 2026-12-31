import { purchasing, requireTransaction } from "./inventory-access.js";
import { checkDrawings, releaseDrawings } from "./supplier-drawings.js";
import { cancelForRevision, verifyReplacement } from "./rfq-revision.js";
import { lineCents } from "./inventory-model.js";
import { sha256 } from "./project-command.js";
import { uuid } from "./project-state.js";
import { reject } from "./vendor-store.js";
import { convertRfq, sourceFor } from "./rfq-sources.js";
import { fileLabel, freezeFiles, quoteAttachment } from "./rfq-files.js";

const date = /^\d{4}-\d\d-\d\d$/;
function value(input = "", max = 2000, required = false) {
  if (
    typeof input !== "string" ||
    input.length > max ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(input) ||
    (required && !input.trim())
  )
    reject(400, "Check the RFQ fields and text lengths.");
  return input.trim();
}
function event(q, actor, at, text) {
  q.updatedAt = at;
  q.history.push({ at, actor, text, round: q.round });
}
export const rfqDigest = (id, token) =>
  sha256("vendor-rfq/v1/" + id + "/" + token);
export function invited(q, hash) {
  return q?.vendors.find(
    (v) => v.accessHash === hash && Date.parse(v.expiresAt) > Date.now(),
  );
}
async function invite(q, v, token, now) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token))
    reject(400, "Generate a fresh private invitation.");
  const hash = await rfqDigest(q.id, token);
  // Refuse a token previously issued to any vendor, even if already revoked.
  if (q.used.includes(hash))
    reject(409, "Generate a separate new link for each vendor.");
  q.used.push(hash);
  v.accessHash = hash;
  v.expiresAt = new Date(Date.parse(now) + 30 * 86400000).toISOString();
}

function snapshot(q) {
  const {
    id,
    number,
    recordType,
    createdAt,
    updatedAt,
    used,
    packages,
    history,
    ...record
  } = q;
  return record;
}
function copyVendor(v, publicView) {
  const entry = ({ files, ...row }) => ({
    ...row,
    files: files.map(fileLabel),
  });
  const copy = {
    name: v.name,
    expiresAt: v.expiresAt,
    offers: v.offers.map(entry),
    messages: v.messages.filter((m) => !publicView || !m.private).map(entry),
  };
  if (!publicView) copy.id = v.id;
  return copy;
}
function ownerCopy(q) {
  const { used, sourceStamp, ...copy } = q;
  copy.vendors = q.vendors.map((v) => copyVendor(v, false));
  copy.files = q.files.map(fileLabel);
  if (q.packages) copy.packages = q.packages.map(ownerCopy);
  return copy;
}
export const ownerRfqs = (records) => (records || []).map(ownerCopy);
const stopped = (q) => ["closed", "ordered", "hold", "draft"].includes(q.stage);

// A buyer's ledger is never an API response to a vendor. Allow only the
// common invitation fields and the particular recipient's own conversation.
export function supplierView(q, v) {
  const {
    id,
    number,
    scope,
    sku,
    name,
    operation,
    quantity,
    unit,
    revision,
    due,
    instructions,
    round,
  } = q;
  const stage = q.stage === "hold" ? "hold" : stopped(q) ? "closed" : "open";
  return {
    rfq: {
      id,
      number,
      stage,
      scope,
      sku,
      name,
      operation,
      quantity,
      unit,
      revision,
      due,
      instructions,
      round,
      files: stopped(q)
        ? []
        : q.files.map(({ fileId, name, size }) => ({ fileId, name, size })),
    },
    vendor: copyVendor(v, true),
  };
}
async function writePackage(
  env,
  identity,
  state,
  command,
  team,
  q,
  now,
  revisions,
) {
  const input = command.rfq,
    issue = command.task === "issue";
  if (
    !input ||
    !Array.isArray(input.vendors) ||
    (!issue && q.stage !== "draft")
  )
    reject(400, "Choose vendors and review the package.");
  if (q.orderId || q.stage === "closed") reject(409, "This request is closed.");
  if (input.scope === "operation" && !team.features.production)
    reject(409, "Turn on production management to quote an operation.");
  if (input.scope === "finished" && !team.features.inventory)
    reject(409, "Turn on inventory to quote a finished part.");
  const selected = await sourceFor(
    env.WORKSHOP_DB,
    identity,
    state,
    input,
    revisions,
  );
  const vendors = [],
    seen = new Set();
  if (input.vendors.length > 12 || (issue && !input.vendors.length))
    reject(400, "Choose up to 12 vendors.");
  for (const row of input.vendors) {
    const vendor = team.vendors.find(
      (entry) => entry.id === row?.id && !entry.archived,
    );
    if (!vendor || seen.has(vendor.id))
      reject(400, "Select distinct active vendors from the directory.");
    seen.add(vendor.id);
    const v = {
      id: vendor.id,
      name: vendor.name,
      offers: [],
      messages: [],
      expiresAt: "",
    };
    if (issue) await invite(q, v, row.token, now);
    vendors.push(v);
  }
  verifyReplacement(q, selected, vendors);
  const revision = value(input.revision, 40, issue),
    due = value(input.due, 10, issue),
    instructions = value(input.instructions, 2000, issue),
    checkNotes = value(input.checkNotes);
  if (input.check !== undefined && typeof input.check !== "boolean")
    reject(400, "Choose a valid PartCheck status.");
  if (
    due &&
    (!date.test(due) ||
      !Number.isFinite(Date.parse(due)) ||
      new Date(due).toISOString().slice(0, 10) !== due)
  )
    reject(400, "Enter a valid RFQ reply date.");
  const quantity = input.quantity;
  if (
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    quantity > 1e9 ||
    Math.round(quantity * 10000) / 10000 !== quantity ||
    (selected.unit === "pcs" && !Number.isInteger(quantity))
  )
    reject(400, "Check quantity. Pieces must be whole numbers.");
  const job =
    selected.workOrderId &&
    state.workOrders.find((j) => j.id === selected.workOrderId);
  const manifest = job?.releaseId
    ? await releaseDrawings(env.WORKSHOP_DB, identity.ownerId, [job])
    : null;
  const files = await freezeFiles(
    env,
    identity.ownerId,
    q,
    input.files,
    manifest,
  );
  checkDrawings(manifest, files, revision);
  // The browser also warns about mismatches. Apply the same check to
  // retained files from an older round, even after the source is gone.
  if (
    issue &&
    files.some(
      (f) => f.model && f.revision?.toLowerCase() !== revision.toLowerCase(),
    )
  )
    reject(409, "Choose a saved model matching the request revision.");
  if (q.round) {
    const archived = snapshot(q);
    if (q.cancelledSelectionId) {
      archived.orderId = q.replacesOrderId;
      archived.selectedId = q.cancelledSelectionId;
      delete q.cancelledSelectionId;
    }
    q.packages.push(archived);
  }
  Object.assign(q, selected, {
    revision,
    due,
    instructions,
    quantity,
    // A manual review records the buyer's conclusion. It is neither a
    // geometry comparison nor an instruction to the supplier.
    check: input.check === true,
    checkNotes,
    files,
    vendors,
    stage: issue ? "open" : "draft",
    ...(issue && { issuedAt: now, issuedBy: team.actorName }),
    selectedId: "",
  });
  if (issue) q.round++;
  event(
    q,
    team.actorName,
    now,
    issue
      ? "Issued package " +
          q.round +
          " to " +
          vendors.map((v) => v.name).join(", ") +
          "."
      : "Saved draft.",
  );
}

function checkMoney(quantity, unitCents, leadDays) {
  if (
    !Number.isSafeInteger(unitCents) ||
    unitCents <= 0 ||
    !Number.isInteger(leadDays) ||
    leadDays < 0 ||
    leadDays > 3650
  )
    reject(400, "Enter a positive price and 0 to 3650 whole lead days.");
  // Reject a price now if the PO ledger could not represent its total.
  lineCents(quantity, unitCents);
}
async function conversation(env, identity, q, v, cmd, team, now) {
  if (!v || !q.round) reject(400, "Choose an invited vendor.");
  const buyer = !!purchasing(identity);
  const actor = buyer ? team.actorName : v.name;
  const row = { id: crypto.randomUUID(), round: q.round, at: now, buyer };
  if (cmd.task === "offer") {
    if (stopped(q)) reject(409, "This request is no longer accepting prices.");
    const { unitCents, leadDays } = cmd;
    checkMoney(q.quantity, unitCents, leadDays);
    const terms = value(cmd.terms);
    row.files = await quoteAttachment(
      env,
      identity.ownerId,
      q,
      v,
      cmd.attachment,
    );
    // A supplier may revise a selected offer. Approval never follows a
    // different price, attachment or set of exceptions automatically.
    if (q.selectedId && q.selectedId === v.offers.at(-1)?.id) {
      q.stage = "open";
      q.selectedId = "";
      event(
        q,
        actor,
        now,
        "The selected offer changed. Selection and approvals cleared.",
      );
    }
    v.offers.push({ ...row, unitCents, leadDays, terms });
    event(q, actor, now, v.name + " · Offer " + v.offers.length + " recorded.");
  } else {
    if (!buyer && stopped(q)) reject(409, "This request is paused or closed.");
    const text = value(cmd.text, 2000, true);
    const privateNote = cmd.task === "private";
    row.files = await quoteAttachment(
      env,
      identity.ownerId,
      q,
      v,
      cmd.attachment,
    );
    v.messages.push({ ...row, text, private: privateNote });
    event(
      q,
      actor,
      now,
      (privateNote ? "Private note" : "Message") + " · " + v.name,
    );
  }
}
const reviews = {
  requestApproval: ["selected", "engineering", "Requested engineering review."],
  approveEngineering: ["engineering", "purchase", "Engineering approved."],
  approvePurchase: ["purchase", "approved", "Purchase approved."],
};
export async function changeRfq(
  env,
  identity,
  state,
  cmd,
  team,
  now,
  revisions,
) {
  const { task, rfqId } = cmd;
  if (!identity.rfqLink) requireTransaction(identity, { action: "rfq", task });
  // Each supplier decision, drawing package and invitation stays scoped to a single line.
  if (cmd.draftLines !== undefined) {
    if (
      identity.rfqLink ||
      rfqId ||
      task !== "draft" ||
      !Array.isArray(cmd.draftLines) ||
      cmd.draftLines.length < 1 ||
      cmd.draftLines.length > 19
    )
      reject(400, "Group up to 20 new draft lines.");
    const { draftLines, ...first } = cmd;
    const result = await changeRfq(
      env,
      identity,
      state,
      first,
      team,
      now,
      revisions,
    );
    const group = state.rfqs.at(-1);
    group.groupId = group.id;
    for (const line of draftLines) {
      const rfq = {
        ...line,
        files: [],
        check: false,
        checkNotes: "",
        vendors: first.rfq.vendors,
        due: first.rfq.due,
        instructions: first.rfq.instructions,
      };
      await changeRfq(
        env,
        identity,
        state,
        { ...first, rfq },
        team,
        now,
        revisions,
      );
      state.rfqs.at(-1).groupId = group.id;
    }
    return result;
  }
  let q = state.rfqs.find((r) => r.id === rfqId);
  if (
    !q &&
    !rfqId &&
    purchasing(identity) &&
    ["draft", "issue"].includes(task)
  ) {
    q = {
      id: crypto.randomUUID(),
      recordType: "vendorRequest",
      number: state.rfqs.reduce((n, r) => Math.max(r.number, n), 1000) + 1,
      round: 0,
      createdAt: now,
      packages: [],
      history: [],
      used: [],
      stage: "draft",
      vendors: [],
    };
    state.rfqs.push(q);
  }
  if (!q) reject(404, "Request unavailable.");
  let result = { rfqId: q.id };
  if (identity.rfqLink) {
    // Check again inside the same admission gate as the write, so an
    // invitation revoked after the first read cannot add a last reply.
    const v = invited(q, identity.rfqLink?.hash);
    if (!v || !["offer", "message"].includes(task))
      reject(403, "Invitation unavailable.");
    await conversation(env, identity, q, v, cmd, team, now);
  } else if (["draft", "issue"].includes(task)) {
    await writePackage(env, identity, state, cmd, team, q, now, revisions);
  } else if (task === "hold" && q.orderId) {
    const reason = value(cmd.text, 2000, true);
    const cancelled = cancelForRevision(state, q, cmd, team, now);
    event(
      q,
      team.actorName,
      now,
      "Cancelled " +
        cancelled.number +
        " for revised pricing and fresh approvals. " +
        reason,
    );
    result.cancelledOrderId = cancelled.id;
  } else if (task === "convert") {
    const po = await convertRfq(
      env.WORKSHOP_DB,
      identity,
      state,
      q,
      cmd,
      team,
      now,
      revisions,
    );
    event(
      q,
      team.actorName,
      now,
      "Created draft " + po.number + " for " + po.vendor + ".",
    );
    result.orderId = po.id;
  } else if (
    ["offer", "message", "private", "revoke", "renew"].includes(task)
  ) {
    const v = q.vendors.find((entry) => entry.id === cmd.vendorId);
    if (!v || !q.round) reject(400, "Choose an invited vendor.");
    if (task === "renew" || task === "revoke") {
      if (task === "renew") {
        if (stopped(q)) reject(409, "This request is paused or closed.");
        await invite(q, v, cmd.token, now);
      } else {
        delete v.accessHash;
        v.expiresAt = "";
      }
      event(
        q,
        team.actorName,
        now,
        (task === "renew" ? "Renewed" : "Revoked") +
          " link for " +
          v.name +
          ".",
      );
    } else await conversation(env, identity, q, v, cmd, team, now);
  } else {
    if (q.orderId || q.stage === "closed")
      reject(409, "This request is closed.");
    let action;
    if (task === "close") {
      q.stage = "closed";
      action = "Closed the request.";
    } else if (task === "hold" && q.round) {
      q.stage = "hold";
      q.selectedId = "";
      action = "Placed on hold. Reissue before purchasing.";
    } else if (task === "select" && !stopped(q)) {
      const winner = q.vendors.find(
        (v) => v.offers.length && v.offers.at(-1).id === cmd.offerId,
      );
      if (!winner) reject(400, "Select a current offer.");
      q.selectedId = cmd.offerId;
      q.stage = "selected";
      action =
        "Selected " + winner.name + " offer " + winner.offers.length + ".";
    } else if (Object.hasOwn(reviews, task)) {
      const [prior, next, text] = reviews[task];
      if (q.stage !== prior || !uuid(q.selectedId))
        reject(
          409,
          "Review the current offer and complete each approval in order.",
        );
      q.stage = next;
      action = text;
    } else reject(400, "Choose an available RFQ action.");
    event(
      q,
      team.actorName,
      now,
      [action, value(cmd.text)].filter(Boolean).join(" "),
    );
  }
  if (
    new TextEncoder().encode(JSON.stringify(q)).length >
    (identity.rfqLink ? 950000 : 1300000)
  )
    reject(
      409,
      "This request has reached its history limit. Start another RFQ.",
    );
  return result;
}
export function reflectPurchase(state, command, team, now) {
  if (!["place", "cancel", "receive"].includes(command.action)) return;
  const order = state.orders.find((o) => o.id === command.orderId);
  if (!order?.rfqId) return;
  const q = state.rfqs.find((r) => r.id === order.rfqId);
  if (!q || q.orderId !== order.id) reject(409, "The linked RFQ has changed.");
  if (["received", "cancelled"].includes(order.status)) q.stage = "closed";
  event(q, team.actorName, now, order.number + " · " + order.status);
}
