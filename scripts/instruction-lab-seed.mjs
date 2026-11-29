import { accountUser } from "../functions/api/accounts.js";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
let currentEnv = null,
  pending = null;
export function instructionLabUrl(env, cookie, origin) {
  if (currentEnv === env && pending) return pending;
  currentEnv = env;
  pending = (async () => {
    const owner = await accountUser(
        new Request(origin + "/api/accounts", { headers: { cookie } }),
        env,
      ),
      project = "1b4f7f78-b0d3-44bc-b82b-45e7f159e221";
    let revision = null;
    async function write(path, data) {
      const response = await handleProjectWorkspace(
        new Request(origin + "/api/project-engine/projects/" + project + path, {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: JSON.stringify({
            ...data,
            operationId: crypto.randomUUID(),
            expectedRevision: revision,
          }),
        }),
        env,
        owner,
      );
      const value = await response.json();
      if (!response.ok) throw Error(value.error || "Could not seed the lab");
      revision = value.revision;
      return value;
    }
    await write("", {
      name: "USB-C Power Supply — Design lab",
      prefix: "USB",
      digits: 3,
    });
    const first = await write("/items", {
      details: { name: "USB-C Trigger Board" },
    });
    await write("/items", { details: { name: "Enclosure" } });
    return (
      "/project.html?" +
      new URLSearchParams({
        project,
        item: first.itemId,
        occurrence: first.occurrenceId,
      })
    );
  })();
  return pending;
}
