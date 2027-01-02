import {
  clean,
  keepNumbers,
  remember,
  nextX,
  reserve,
  newCollection,
  restart,
} from "./development-history.js";
import { previewNumbers, reserveDrafts } from "./development-numbers.js";
import { lifecycle, lifecycleActions } from "./development-lifecycle.js";
import { revisionsSQL } from "./project-part-numbers.js";
import { privateJson } from "./http.js";
import { taskIdentity } from "./team.js";
import { inventoryAccess } from "./inventory-access.js";
import { workspaceFeatures } from "./workspace-features.js";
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
    delete p.cad;
  } else if (p.details) {
    if (!p.reserved) p.devRevision = nextX(w, p);
    delete p.reserved;
    delete p.pending;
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
  if (cmd.action === "collection") {
    reserve(data, newCollection(data, cmd, people), cmd);
    return;
  }
  if (cmd.action === "create") {
    const items = w
      ? w.items.map(({ details, workshop, ...x }) => ({
          ...x,
          setup: details,
          id: tmp(data),
          version: uuid(),
          cad: false,
        }))
      : [draft(data, cmd, true)];
    if (!w?.collection) items[0].name = text(cmd.name);
    data.spaces.unshift({
      id: uuid(),
      name: text(cmd.name),
      items,
      ...(w?.collection ? { collection: true, prefix: w.prefix, dev: 1 } : {}),
      jobs: [],
      releases: [],
    });
    return;
  }
  check(w, "Workspace unavailable.", 404);
  if (cmd.action === "renameCollection") {
    check(w.collection, "Edit the standalone part to change its name.");
    w.name = clean(cmd.name, 100, true);
    return;
  }
  if (cmd.action === "rename") {
    check(
      Array.isArray(cmd.rows) &&
        cmd.rows.length &&
        cmd.rows.length <= w.items.length,
      "Select parts to name.",
    );
    let changed = false;
    for (const row of cmd.rows) {
      const item = w.items.find((p) => p.version === row?.version);
      check(
        item?.details &&
          !item.root &&
          !item.ref &&
          !w.releases.some((r) =>
            r.parts.some((x) => x.version === item.version),
          ),
        "Only active draft names can be changed.",
      );
      const name = text(row.name);
      if (name === item.name) continue;
      if (!item.reserved) remember(w, item);
      item.name = name;
      advance(w, item);
      changed = true;
    }
    if (changed && !w.collection) advance(w, w.items[0]);
    return;
  }
  if (cmd.action === "reserve" || cmd.action === "restart") {
    const changed =
      cmd.action === "reserve"
        ? (reserve(data, w, cmd), true)
        : restart(data, w, cmd);
    if (changed && !w.collection) advance(w, w.items[0]);
    return;
  }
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
    delete j.disposition;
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
    check(
      !p.reserved && (!p.root || !w.items.some((x) => x.reserved)),
      "Name reserved parts before ordering a prototype.",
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
      dev: w.dev || 1,
      person: cmd.person,
      qty: qty(cmd.qty),
      operation: text(cmd.operation),
      notes: text(cmd.notes || "", 1200, true),
      item: {
        ...snapshot(p),
        root: !!p.assembly || (p.root && w.items.length > 1),
      },
      components: p.root ? w.items.slice(1).map(snapshot) : [],
      status: "Assigned",
      result: "",
    });
    return;
  }
  if (cmd.action === "releaseParts") {
    check(release, "Only the workspace owner can publish parts.", 403);
    check(
      Array.isArray(cmd.parts) &&
        cmd.parts.length > 0 &&
        cmd.parts.length <= w.items.length,
      "Choose parts to release.",
    );
    const seen = new Set(
      w.releases.flatMap((r) => r.parts.map((x) => x.version)),
    );
    const parts = cmd.parts.map((x) => {
      const part = w.items.find((i) => i.version === x?.version);
      check(
        part &&
          part.details &&
          !part.root &&
          !part.ref &&
          !part.reserved &&
          !seen.has(part.version),
        "Choose named, unreleased parts.",
      );
      seen.add(part.version);
      return {
        version: part.version,
        partId: text(x.partId, 64),
        number: part.details.part_number,
      };
    });
    w.releases.unshift({
      dev: w.dev || 1,
      version: uuid(),
      date: new Date().toISOString(),
      parts,
    });
    return;
  }
  if (cmd.action === "published") {
    check(
      !w.collection && !w.items.some((i) => i.reserved),
      "Name the remaining parts before releasing this design.",
    );
    check(release, "Only the workspace owner can publish a design.", 403);
    check(
      Array.isArray(cmd.parts) && cmd.parts.length === w.items.length,
      "Incomplete design.",
    );
    if (w.releases.some((x) => x.version === w.items[0].version)) return;
    w.releases.unshift({
      dev: w.dev || 1,
      version: w.items[0].version,
      date: new Date().toISOString(),
      parts: w.items.map((x, i) => ({
        version: x.version,
        partId: text(cmd.parts[i], 64),
        number: x.details?.part_number,
      })),
    });
    return;
  }
  if (cmd.action === "add") {
    check(w.items.length < 500, "Use a smaller assembly.");
    w.items.push(draft(data, cmd));
  } else {
    check(p, "Choose a component.");
    if (cmd.action === "remove") {
      check(!p.root, "Cannot remove the assembly root.");
      remember(w, p);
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
        // Quantity belongs to the assembly, not the component definition.
        const modified = ["name", "material", "notes"].some(
          (k) => p[k] !== changes[k],
        );
        if (modified && !p.reserved) remember(w, p);
        Object.assign(p, changes);
        if (modified && !p.root) advance(w, p);
      }
    } else check(false, "Unknown development action.");
  }
  if (w.collection) return;
  w.name = w.items[0].name;
  advance(w, w.items[0]);
}

export async function developmentState(db, actor, command, bucket) {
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
  const features =
    command?.action === "preview" ? null : await workspaceFeatures(db);
  if (command) {
    const conflict =
      "Someone else changed this workspace. Reload before saving.";
    check(
      command.revision === revision && command.owner === key,
      conflict,
      409,
    );
    if (command.action === "preview") {
      check(info(actor).edit, "Engineering access required.", 403);
      return previewNumbers(db, key, state, command);
    }
    if (command.action === "collection" && command.ownerId)
      check(features.team, "Team management is off in Website settings.", 403);
    let versions = null,
      stage;
    if (lifecycleActions.has(command.action)) {
      const operation = await lifecycle(
        db,
        bucket,
        actor,
        state,
        command,
        info(actor),
      );
      if (operation.preview) return operation.preview;
      versions = operation.versions ?? null;
      stage = operation.stage;
    } else {
      check(
        !state.spaces.find((s) => s.id === command.space)?.decision ||
          ["status", "create"].includes(command.action),
        "Cancel the pending request before editing this development.",
        409,
      );
      changeDevelopment(state, command, actor);
      const active = state.spaces.find((w) => w.id === command.space);
      // A collection title edit must leave all saved reservation data untouched.
      if (active && command.action !== "renameCollection") keepNumbers(active);
      if (command.action === "releaseParts") {
        const batch = active.releases[0].parts;
        const receipts = await db
          .prepare(
            `SELECT c.part_id AS id,i.part_number AS number FROM engine_company_parts c
        JOIN engine_projects p ON p.id=c.storage_id JOIN engine_items i ON i.project_id=c.storage_id AND i.id=c.item_id
        WHERE p.owner_id=? AND c.part_id IN (SELECT value FROM json_each(?))`,
          )
          .bind(key, JSON.stringify(batch.map((x) => x.partId)))
          .all();
        check(
          batch.every((p) =>
            receipts.results.some(
              (r) => r.id === p.partId && r.number === p.number,
            ),
          ),
          "Verify the released parts before recording their revisions.",
          409,
        );
      }
      versions = [
        "create",
        "add",
        "edit",
        "remove",
        "reserve",
        "collection",
        "restart",
        "rename",
      ].includes(command.action)
        ? await reserveDrafts(db, key, state, command)
        : null;
      if (active && versions !== null) keepNumbers(active);
    }
    check(
      new TextEncoder().encode(JSON.stringify(state)).length < 1499900,
      "Workspace storage limit reached.",
      413,
    );
    const finish = await stage?.(state, revision);
    const payload = JSON.stringify(state);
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
    await finish?.();
    revision++;
  }
  return {
    owner: key,
    revision,
    ...info(actor),
    team: features.team,
    spaces: state.spaces,
    archives: (state.archives || []).map(
      ({ space, by, date, numbers, links }) => ({
        id: space.id,
        name: space.name,
        by,
        date,
        numbers,
        collections: links.map((g) => g.name),
      }),
    ),
    retired: state.retired || [],
  };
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
        Number(request.headers.get("content-length")) <= 256000,
        "Request too large.",
        413,
      );
      const body = await request.text();
      check(body.length <= 256000, "Request too large.", 413);
      command = JSON.parse(body);
      check(command?.action, "Missing action.");
    }
    return privateJson(
      await developmentState(env.WORKSHOP_DB, actor, command, env.PHOTOS),
    );
  } catch (e) {
    return privateJson(
      { error: e.status ? e.message : "Could not load or save Development." },
      e.status || 500,
    );
  }
}
