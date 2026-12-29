import { privateJson } from "./http.js";
import { sha256 } from "./project-command.js";
import { uuid } from "./project-state.js";
import { commitInventory } from "./inventory-store.js";
import { changeSales } from "./sales-quotes.js";
import { workspaceFeatures } from "./workspace-features.js";

const tokenFormat = /^[a-f0-9]{64}$/;
const digest = (id, token) => sha256("quotation/v1/" + id + "/" + token);
const localDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Phoenix",
});
const active = (q, now) =>
  q?.recordType === "salesQuote" &&
  ["sent", "accepted", "declined"].includes(q.stage) &&
  q.valid >= localDate.format(new Date(now));

function reject(
  message = "This link is unavailable or expired. Ask for a current quote.",
  status = 404,
) {
  throw Object.assign(Error(message), { status, publicMessage: message });
}

// Only the signed-in owner can issue or revoke a link. The raw token is
// returned to nobody by the ledger and does not belong in exports or logs.
export async function shareQuote(state, command, actor, now) {
  const q = state.quotes.find((row) => row.id === command.quoteId);
  if (!q) reject();
  if (command.revoke === true) {
    delete q.approvalHash;
  } else {
    if (!active(q, now) || !q.lines?.some((l) => l.approval === "pending"))
      reject();
    if (typeof command.token !== "string" || !tokenFormat.test(command.token))
      reject("Create a new link.", 400);
    q.approvalHash = await digest(q.id, command.token);
  }
  Object.assign(q, { updatedAt: now, updatedBy: actor });
  return { quoteId: q.id };
}

// Explicit allowlist. Cost, stock position, supplier, PO and owner identity
// never leave the private workspace through the customer route.
function customerCopy(q) {
  const {
    customer,
    number,
    revision,
    date,
    notes,
    valid,
    rfq,
    totalCents,
    ready,
  } = q;
  const lines = q.lines.map(
    ({
      lineNo,
      sku,
      description,
      partRevision,
      unit,
      quantity,
      unitCents,
      totalCents,
      days,
      ready,
      priority,
      group,
      requiresLine,
      approval,
      kind,
    }) => ({
      lineNo,
      sku,
      description,
      partRevision,
      unit,
      quantity,
      unitCents,
      totalCents,
      days,
      ready,
      priority,
      group,
      ...(requiresLine && { requiresLine }),
      approval,
      kind,
    }),
  );
  return {
    customer,
    number,
    revision,
    date,
    notes,
    valid,
    rfq,
    totalCents,
    ready,
    lines,
  };
}

async function choices(request) {
  if (
    !/^application\/json(?:\s*;|$)/i.test(
      request.headers.get("content-type") || "",
    ) ||
    !request.body
  )
    reject("JSON required.", 400);
  let size = 0;
  const data = new Uint8Array(4096);
  const reader = request.body.getReader();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (size + value.byteLength > data.length) {
      await reader.cancel();
      reject("Reply too long.", 413);
    }
    data.set(value, size);
    size += value.byteLength;
  }
  let body;
  try {
    body = JSON.parse(new TextDecoder().decode(data.subarray(0, size)));
  } catch {
    reject("Invalid reply.", 400);
  }
  const { name, reference, acceptLines, declineLines } = body || {};
  if (
    typeof name !== "string" ||
    !name.trim() ||
    name.length > 80 ||
    /[\x00-\x1f\x7f]/.test(name) ||
    typeof reference !== "string" ||
    !reference.trim() ||
    reference.length > 80 ||
    /[\x00-\x1f\x7f]/.test(reference)
  )
    reject("Enter your name and a PO or reference.", 400);
  if (
    !Array.isArray(acceptLines) ||
    !Array.isArray(declineLines) ||
    !(acceptLines.length + declineLines.length) ||
    ![...acceptLines, ...declineLines].every(Number.isSafeInteger)
  )
    reject("Choose lines to approve or decline.", 400);
  return {
    name: name.trim(),
    reference: reference.trim(),
    acceptLines,
    declineLines,
  };
}

export async function handleQuotation(request, env) {
  try {
    if (!["GET", "POST"].includes(request.method))
      reject("Method not allowed.", 405);
    if (
      request.method === "POST" &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      reject("Invalid origin.", 403);
    const auth = /^Bearer ([a-f0-9-]{36})\.([a-f0-9]{64})$/.exec(
      request.headers.get("authorization") || "",
    );
    if (!auth || !uuid(auth[1])) reject();
    const [, id, token] = auth;
    const hash = await digest(id, token);
    const db = env.WORKSHOP_DB;
    const row = await db
      .prepare(
        `SELECT r.owner_id, r.payload, h.revision FROM inventory_routes r
      JOIN inventory_heads h ON h.owner_id=r.owner_id
      WHERE r.kind='batches' AND r.id=? AND json_extract(r.payload,'$.approvalHash')=?`,
      )
      .bind(id, hash)
      .first();
    if (!row) reject();
    const quote = JSON.parse(row.payload);
    if (!active(quote, Date.now())) reject();
    const features = await workspaceFeatures(db);
    if (!features.inventory || !features.production) reject();
    if (request.method === "GET") return privateJson(customerCopy(quote));
    const { name, reference, acceptLines, declineLines } =
      await choices(request);
    // The browser cannot specify a ledger command, identity, quoted price
    // or order ID. Recheck the exact capability inside the revision gate.
    const identity = {
      ownerId: row.owner_id,
      userId: "quotation/" + id,
      responseQuoteId: id,
    };
    const payload = {
      action: "acceptQuote",
      quoteId: id,
      reference,
      acceptLines,
      declineLines,
      operationId: crypto.randomUUID(),
      expectedRevision: row.revision,
      date: localDate.format(),
    };
    await commitInventory(
      db,
      identity,
      payload,
      async (state, cmd, now, revisions) => {
        const current = state.quotes.find((q) => q.id === id);
        if (!active(current, now) || current.approvalHash !== hash) reject();
        return changeSales(
          db,
          identity,
          state,
          cmd,
          { actorName: "Customer link · " + name },
          now,
          revisions,
        );
      },
    );
    return privateJson({ recorded: true });
  } catch (error) {
    if (error.publicMessage)
      return privateJson({ error: error.publicMessage }, error.status);
    // Ledger conflicts can contain internal references, never forward them.
    if ([400, 404, 409].includes(error.status))
      return privateJson(
        {
          error:
            "This response could not be recorded. Reopen the link and check the remaining lines or contact the shop.",
        },
        409,
      );
    return privateJson(
      { error: "Quotation unavailable. Please try again later." },
      503,
    );
  }
}
