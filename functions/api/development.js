import { reserveDrafts } from "./development-numbers.js";
import { revisionsSQL } from "./project-part-numbers.js";
import { privateJson } from "./http.js";
import { taskIdentity } from "./team.js";
import { inventoryAccess } from "./inventory-access.js";
import { canEdit } from "../../assets/department-access.js";

const uuid = () => crypto.randomUUID();
const check = (ok, message, status = 400) => {
  if (!ok) throw Object.assign(Error(message), { status });
};
function text(x, max = 180, optional = false) {
  check(
    typeof x === "string" && x.length <= max && (optional || x.trim()),
    "Check the name, material and instructions.",
  );
  return x.trim();
}
function qty(n) {
  check(
    Number.isSafeInteger(n) && n >= 1 && n <= 99999,
    "Enter a whole quantity between 1 and 99999.",
  );
  return n;
}
function info(actor) {
  const access = inventoryAccess(actor);
  return {
    edit: canEdit(access, "Engineering"),
    release: actor.admin,
    person: actor.personId,
    people: actor.directory.people
      .filter((p) => !p.archived)
      .map(({ id, name }) => ({ id, name })),
  };
}
const statuses = [
  "Assigned",
  "Acknowledged",
  "In process",
  "On hold",
  "Completed",
];
const tmp = (data) => "D-" + String(++data.number).padStart(4, "0");
// A published identity stays with its production part. Continue editing a
// released design as a new development part, preserving old snapshots.
function advance(w, p) {
  if (w.releases.some((r) => r.parts.some((x) => x.version === p.version))) {
    p.setup = p.details;
    delete p.details;
    delete p.workshop;
  } else if (p.details) {
    p.devRevision++;
    p.details.name = p.name;
  }
  p.version = uuid();
}
const draft = (data, d, root = false) => ({
  id: tmp(data),
  root,
  name: text(d.name),
  qty: root ? 1 : qty(d.qty),
  material: text(d.material || "", 160, true),
  notes: text(d.notes || "", 1200, true),
  ref: d.ref ? text(d.ref, 64) : "",
  version: uuid(),
});
// Revision checks protect a single workspace's component tree, release receipts and prototype snapshots together.
export function changeDevelopment(data, cmd, actor) {
  const { edit, release, people } = info(actor);
  const w = data.spaces.find((s) => s.id === cmd.space);
  const canUpdate = cmd.action === "status";
  check(edit || canUpdate, "Engineering access required.", 403);
  if (cmd.action === "create") {
    const items = w
      ? w.items.map(({ details, workshop, ...x }) => ({
          ...x,
          setup: details,
          id: tmp(data),
          version: uuid(),
        }))
      : [draft(data, cmd, true)];
    items[0].name = text(cmd.name);
    data.spaces.unshift({
      id: uuid(),
      name: text(cmd.name),
      items,
      jobs: [],
      releases: [],
    });
    return;
  }
  check(w, "Workspace unavailable.", 404);
  const p = w.items.find((x) => x.id === cmd.item);
  if (canUpdate) {
    const j = w.jobs.find((x) => x.id === cmd.job);
    check(j, "Prototype unavailable.", 404);
    check(
      actor.admin ||
        j.person === actor.personId ||
        canEdit(inventoryAccess(actor), j.item.root ? "Assembly" : "Machining"),
      "Only the assigned operator or production department may update this prototype.",
      403,
    );
    check(statuses.includes(cmd.status), "Invalid status.");
    j.status = cmd.status;
    j.result = text(cmd.result || "", 1800, true);
    if (cmd.person !== undefined && cmd.person !== j.person) {
      check(
        edit || canEdit(inventoryAccess(actor), "Manufacturing"),
        "Cannot reassign this prototype.",
        403,
      );
      check(
        people.some((r) => r.id === cmd.person),
        "Choose an active operator.",
      );
      j.person = cmd.person;
      j.status = "Assigned";
    }
    return;
  }
  if (cmd.action === "prototype") {
    check(p && !p.ref, "Select a development part or assembly.");
    check(
      people.some((r) => r.id === cmd.person),
      "Choose an active operator.",
    );
    function snapshot(item) {
      const copy = structuredClone(item);
      if (
        w.releases.some((r) => r.parts.some((x) => x.version === item.version))
      )
        copy.published = true;
      return copy;
    }
    w.jobs.unshift({
      id: "PT-" + String(++data.jobNumber).padStart(4, "0"),
      person: cmd.person,
      qty: qty(cmd.qty),
      operation: text(cmd.operation),
      notes: text(cmd.notes || "", 1200, true),
      item: { ...snapshot(p), root: p.root && w.items.length > 1 },
      components: p.root ? w.items.slice(1).map(snapshot) : [],
      status: "Assigned",
      result: "",
    });
    return;
  }
  if (cmd.action === "published") {
    check(release, "Only the workspace owner can publish a design.", 403);
    check(
      Array.isArray(cmd.parts) && cmd.parts.length === w.items.length,
      "Incomplete design.",
    );
    if (w.releases.some((x) => x.version === w.items[0].version)) return;
    w.releases.unshift({
      version: w.items[0].version,
      date: new Date().toISOString(),
      parts: w.items.map((x, i) => ({
        version: x.version,
        partId: text(cmd.parts[i], 64),
      })),
    });
    return;
  }
  if (cmd.action === "add") {
    check(w.items.length < 100, "Use a smaller assembly.");
    w.items.push(draft(data, cmd));
  } else {
    check(p, "Choose a component.");
    if (cmd.action === "remove") {
      check(!p.root, "Cannot remove the assembly root.");
      w.items.splice(w.items.indexOf(p), 1);
    } else if (cmd.action === "edit") {
      if (p.ref) {
        if (p.qty === qty(cmd.qty)) return;
        p.qty = cmd.qty;
      } else {
        const changes = {
          name: text(cmd.name),
          material: text(cmd.material || "", 160, true),
          notes: text(cmd.notes || "", 1200, true),
          qty: p.root ? 1 : qty(cmd.qty),
        };
        if (Object.keys(changes).every((k) => p[k] === changes[k])) return;
        Object.assign(p, changes);
        if (!p.root) advance(w, p);
      }
    } else check(false, "Unknown development action.");
  }
  w.name = w.items[0].name;
  advance(w, w.items[0]);
}

export async function developmentState(db, actor, command) {
  const key = actor.ownerId;
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS development_workspaces(owner TEXT PRIMARY KEY, revision INTEGER NOT NULL, payload TEXT NOT NULL)",
    )
    .run();
  const prior = await db
    .prepare(
      "SELECT revision,payload FROM development_workspaces WHERE owner=?",
    )
    .bind(key)
    .first();
  const state = prior
    ? JSON.parse(prior.payload)
    : { number: 0, jobNumber: 0, spaces: [] };
  let revision = prior?.revision || 0;
  if (command) {
    const conflict =
      "Someone else changed this workspace. Reload before saving.";
    check(
      command.revision === revision && command.owner === key,
      conflict,
      409,
    );
    changeDevelopment(state, command, actor);
    const versions = ["create", "add", "edit", "remove"].includes(
      command.action,
    )
      ? await reserveDrafts(db, key, state, command)
      : null;
    const payload = JSON.stringify(state);
    check(
      new TextEncoder().encode(payload).length < 1500000,
      "Workspace storage limit reached.",
      413,
    );
    const result = await db
      .prepare(
        `INSERT INTO development_workspaces(owner,revision,payload)
        SELECT ?,?,? WHERE ${versions === null ? "1" : "(" + revisionsSQL + ")=?"}
        ON CONFLICT(owner) DO UPDATE SET payload=excluded.payload,revision=excluded.revision WHERE development_workspaces.revision=?`,
      )
      .bind(
        key,
        revision + 1,
        payload,
        ...(versions === null ? [] : [key, versions]),
        revision,
      )
      .run();
    check(result.meta.changes === 1, conflict, 409);
    revision++;
  }
  return { owner: key, revision, ...info(actor), spaces: state.spaces };
}
export async function handleDevelopment(request, env) {
  try {
    check(["POST", "GET"].includes(request.method), "Method not allowed.", 405);
    const actor = await taskIdentity(request, env);
    check(actor, "Sign in first.", 401);
    let command = null;
    if (request.method === "POST") {
      check(
        request.headers.get("origin") === new URL(request.url).origin,
        "Invalid origin.",
        403,
      );
      check(
        Number(request.headers.get("content-length")) <= 32000,
        "Request too large.",
        413,
      );
      command = await request.json();
      check(command?.action, "Missing action.");
    }
    return privateJson(await developmentState(env.WORKSHOP_DB, actor, command));
  } catch (e) {
    return privateJson(
      { error: e.status ? e.message : "Could not load or save Development." },
      e.status || 500,
    );
  }
}
