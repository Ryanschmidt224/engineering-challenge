import { changeInventory, getWorkflow } from "../inventory-client.js";
import { resolveEntry } from "./workflow.js";
import { beginActivity } from "../activity-feedback.js";
import { templateName } from "./template-model.js";

export function updateAssignment(target, field, value, directory) {
  const list = field === "owner" ? directory.people : directory.vendors;
  target[field] = value;
  const row = resolveEntry(list, "", value);
  target[field + "Id"] = row && !row.archived ? row.id : "";
}

// Resolve by ID after a rename, but never claim that an unknown or archived
// person will get work. Unmatched names stay local until explicitly added.
function unresolved(template, directory) {
  for (const item of [template, ...template.steps]) {
    const isVendor = item === template,
      field = isVendor ? "vendor" : "owner",
      kind = isVendor ? "vendors" : "people";
    const id = item[field + "Id"],
      name = item[field].trim();
    if (!name && !id) continue;
    const entry = resolveEntry(directory[kind], id, name);
    if (!entry || entry.archived) {
      return { template, item, field, kind, name, archived: !!entry?.archived };
    }
    item[field + "Id"] = entry.id;
    item[field] = entry.name;
  }
  return null;
}

export function templateStore(host, initial, report) {
  let state = initial,
    timer,
    inflight = false,
    request,
    error;
  const templates = structuredClone(initial.templates);
  const pending = new Map();
  const problem = () =>
    [...pending.keys()].map((t) => unresolved(t, state.team)).find(Boolean);
  function status() {
    report({
      busy: inflight,
      dirty: pending.size > 0,
      error,
      problem: problem(),
    });
  }
  function makeRequest() {
    for (const [item, version] of pending) {
      if (!unresolved(item, state.team))
        return {
          item,
          version,
          command: { action: "saveTemplate", template: structuredClone(item) },
        };
    }
  }
  // Stock counts and unrelated orders share this revision. A stale write
  // can rebase only if no template in this tab changed on the server.
  async function commit(command) {
    try {
      return await changeInventory(state, command);
    } catch (reason) {
      if (reason.status !== 409) throw reason;
      const latest = await getWorkflow();
      if (JSON.stringify(latest.templates) !== JSON.stringify(state.templates))
        throw reason;
      state = latest;
      return changeInventory(state, command);
    }
  }
  async function flush() {
    clearTimeout(timer);
    if (inflight || error) return;
    request ??= makeRequest();
    if (!request) {
      status();
      return;
    }
    inflight = true;
    status();
    const finish = beginActivity(host, "Saving template…");
    try {
      state = await commit(request.command);
      if (pending.get(request.item) === request.version)
        pending.delete(request.item);
      request = null;
    } catch (reason) {
      error = reason;
      // A lost response must retry the original revision, ID and payload.
      if (!reason.uncertain) request = null;
    } finally {
      finish();
      inflight = false;
      status();
    }
    if (!error && pending.size) timer = setTimeout(flush, 200);
  }
  function change(item, immediate = false) {
    if (error && !error.uncertain && error.status === 400) error = null;
    pending.set(item, Symbol());
    clearTimeout(timer);
    status();
    timer = setTimeout(flush, immediate ? 0 : 550);
  }
  for (const t of templates) unresolved(t, state.team);
  return {
    templates,
    change,
    flush,
    status,
    get dirty() {
      return !!pending.size;
    },
    get team() {
      return state.team;
    },
    refreshTeam(team) {
      state.team = team;
      for (const t of templates) unresolved(t, team);
      status();
      if (pending.size) void flush();
    },
    retry() {
      error = null;
      void flush();
    },
  };
}
