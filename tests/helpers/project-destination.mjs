import assert from "node:assert/strict";
import { engineOrigin } from "./project-engine.mjs";
import { handleProjectWorkspace } from "../../functions/api/project-workspace-api.js";

export const ok = ({ status, result }) => {
  assert.equal(status, 200, JSON.stringify(result));
  return result;
};

export async function destination(f, owner = f.owner, prefix = "DST") {
  const projectId = crypto.randomUUID();
  const base = engineOrigin + "/api/project-engine/projects/" + projectId;
  let revision = null;
  async function call(path, method = "GET", data = {}, options = {}) {
    const body = {
      ...data,
      operationId: options.operationId || crypto.randomUUID(),
      expectedRevision: options.revision ?? revision,
    };
    const request = new Request(base + path, {
      method,
      headers: { origin: engineOrigin, "content-type": "application/json" },
      ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
    });
    const response = await handleProjectWorkspace(request, f.env, owner);
    const result = await response.json();
    if (response.ok && result.revision) revision = result.revision;
    return { status: response.status, result };
  }
  ok(await call("", "POST", { name: "Destination", prefix }));
  return {
    projectId,
    call,
    state: async () => ok(await call("/state")),
    use: (data, options) => call("/library-items", "POST", data, options),
    revision: () => revision,
  };
}
