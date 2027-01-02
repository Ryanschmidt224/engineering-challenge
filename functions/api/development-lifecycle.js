import { guard, clean } from "./development-history.js";
import { linkedCollections } from "./development-links.js";
import { draftDefinitions, retirementKey } from "./retired-numbers.js";
import {
  revisionsSQL,
  ownerPartNumberReservations,
} from "./project-part-numbers.js";
import { reserveDrafts } from "./development-numbers.js";

export const lifecycleActions = new Set([
  "impact",
  "requestDecision",
  "replyDecision",
  "cancelDecision",
  "finishDecision",
  "restoreDevelopment",
  "reissueNumber",
]);
const conflict =
  "The affected parts or people changed. Review and send a new request.";
const now = () => new Date().toISOString();
function deadline(cmd) {
  if (cmd.policy !== "request") return null;
  const d = new Date(cmd.deadline);
  guard(
    typeof cmd.deadline === "string" && Number.isFinite(+d) && +d > Date.now(),
    "Choose a future approval deadline.",
  );
  return d.toISOString();
}

async function reissue(state, cmd, by, db, owner) {
  const row = state.retired?.[cmd.index];
  guard(
    row &&
      !row.reissued &&
      cmd.confirm === row.number &&
      cmd.acknowledge === true,
    "Confirm the exact retired number.",
  );
  const name = clean(cmd.name, 100, true),
    reason = clean(cmd.reason, 400, true);
  const key = retirementKey(row.number);
  const used = (await ownerPartNumberReservations(db, owner).all()).results;
  guard(
    !used.some((p) => retirementKey(p.part_number) === key) &&
      ![
        ...state.spaces.flatMap(draftDefinitions),
        ...(state.archives || []).flatMap((a) => a.numbers),
      ].some((p) => retirementKey(p.number) === key),
    "That number is reserved by another part.",
    409,
  );
  // One transaction transfers the reservation directly to a fresh draft.
  // Never create an interval in which automatic numbering could claim it.
  const id = crypto.randomUUID();
  const item = {
    id: "D-" + String(++state.number).padStart(4, "0"),
    root: true,
    qty: 1,
    name,
    version: crypto.randomUUID(),
    material: "",
    notes: "",
    ref: "",
    assembly: row.assembly,
  };
  state.spaces.unshift({ id, name, items: [item], jobs: [], releases: [] });
  row.reissued = { name, reason, by, date: now(), id };
  const versions = await reserveDrafts(db, owner, state, {
    action: "create",
    assignNumber: false,
    details: { part_number: row.number },
  });
  item.details.part_number = row.number;
  return { versions };
}

export async function lifecycle(db, bucket, actor, state, cmd, access) {
  const by =
    access.people.find((p) => p.id === actor.personId)?.name ||
    actor.userId ||
    actor.ownerId;
  const w = state.spaces.find((p) => p.id === cmd.space);
  const owner = actor.ownerId;
  const req = w?.decision;
  if (cmd.action === "replyDecision") {
    const recipient = req?.people.find((p) => p.id === actor.personId);
    guard(
      recipient && cmd.request === req.id && typeof cmd.approve === "boolean",
      "Only the affected person may respond.",
      403,
    );
    recipient.reply = {
      approve: cmd.approve,
      note: clean(cmd.note, 400),
      at: now(),
    };
    return {};
  }
  guard(access.edit, "Engineering access required.", 403);
  if (cmd.action === "reissueNumber") return reissue(state, cmd, by, db, owner);
  if (cmd.action === "restoreDevelopment") {
    const a = state.archives?.find((a) => a.space.id === cmd.space);
    guard(a && cmd.confirm === a.space.id, "Confirm the archived development.");
    const source = await linkedCollections(db, bucket, actor, a, true);
    guard(
      source.links.length === a.links.length,
      "A linked collection is missing. Restore it before restoring this development.",
      409,
    );
    state.archives.splice(state.archives.indexOf(a), 1);
    state.spaces.unshift(a.space);
    return { stage: source.stage };
  }
  guard(w, "Development unavailable.", 404);
  if (cmd.action === "cancelDecision") {
    guard(
      req && req.id === cmd.request,
      "This request is no longer open.",
      409,
    );
    delete w.decision;
    return {};
  }
  const source = await linkedCollections(db, bucket, actor, w);
  const { links, people, signature } = source;
  const numbers = draftDefinitions(w);
  if (cmd.action === "impact")
    return { preview: { links, people, signature, numbers } };
  guard(
    ["archive", "delete"].includes(cmd.mode) && signature === cmd.signature,
    conflict,
    409,
  );
  if (cmd.action === "requestDecision") {
    guard(
      !req && people.length && ["require", "request"].includes(cmd.policy),
      "Cancel the existing request before sending another.",
      409,
    );
    w.decision = {
      id: crypto.randomUUID(),
      mode: cmd.mode,
      policy: cmd.policy,
      people,
      links,
      signature,
      deadline: deadline(cmd),
      message: clean(cmd.message, 400),
      by,
      date: now(),
    };
    return {};
  }
  guard(
    cmd.action === "finishDecision" && cmd.confirm === w.id,
    "Confirm this development.",
  );
  if (req) {
    guard(
      cmd.request === req.id &&
        req.mode === cmd.mode &&
        signature === req.signature,
      conflict,
      409,
    );
    const assumed =
      req.policy === "request" && Date.parse(req.deadline) <= Date.now();
    guard(
      req.people.every((p) => (p.reply ? p.reply.approve : assumed)),
      "Approvals are pending or someone objected.",
      409,
    );
  } else
    guard(
      cmd.policy === "none" && cmd.withoutApproval === true,
      "Confirm proceeding without approval.",
    );
  // A production release may have committed while its development receipt
  // was still in flight. Never retire a live production identity.
  const [library, token] = await db.batch([
    ownerPartNumberReservations(db, owner),
    db.prepare(revisionsSQL).bind(owner),
  ]);
  const live = new Set(
    library.results.map((r) => retirementKey(r.part_number)),
  );
  guard(
    !numbers.some((n) => live.has(retirementKey(n.number))),
    "Finish recording the released parts before continuing.",
    409,
  );
  delete w.decision;
  state.spaces.splice(state.spaces.indexOf(w), 1);
  if (cmd.mode === "archive") {
    (state.archives ??= []).unshift({
      space: w,
      links,
      numbers,
      by,
      date: now(),
    });
  } else {
    const date = now();
    (state.retired ??= []).unshift(
      ...numbers.map((r) => ({ ...r, source: w.name, by, date })),
    );
  }
  return { stage: source.stage, versions: token.results[0].versions };
}
