import { partHref } from "./part-links.js";
import { createProjectClient } from "./project-client.js";
import { projectPhotoUrl } from "./project-photo-urls.js";
import { requestResult } from "./request-result.js";

const sessions = new WeakMap();
const route = (itemId) => "/items/" + itemId + "/changes";

export async function loadChanges(ctx, item) {
  const projectId = ctx.client.state.project.id;
  const scope = await ctx.client.request("/" + projectId + route(item.id));
  if (scope.projectId !== projectId || scope.itemId !== item.id)
    throw Error("Reopen this part to load its changes.");
  return scope;
}

export async function changeQueue() {
  return requestResult(
    "/api/project-engine/changes",
    { credentials: "same-origin", cache: "no-store" },
    {
      valid: (value) =>
        Array.isArray(value?.scopes) && Array.isArray(value.people),
    },
  );
}

export function changeHref(partId, params = {}) {
  const [path, search] = partHref({ partId }).split("?");
  const query = new URLSearchParams(search);
  for (const [key, value] of Object.entries(params))
    if (value != null && value !== "") query.set(key, value);
  return path + "?" + query;
}
export function changeFile(scope, id) {
  return projectPhotoUrl(scope.projectId, id);
}
export function personName(scope, id) {
  return scope.people.find((p) => p.id === id)?.name || "Unassigned";
}

// Keep failed uploads and writes replayable on the same form. Never give an
// editor a new revision after a concurrent save or a lost response.
export async function saveChange(scope, body, files = []) {
  if (!sessions.has(scope))
    sessions.set(scope, {
      client: createProjectClient(),
      uploaded: new WeakMap(),
      revision: scope.revision,
    });
  const session = sessions.get(scope);
  if (session.busy) throw Error("A change is already being saved.");
  session.busy = true;
  try {
    const ids = async (values) => {
      const result = [];
      for (const file of values) {
        if (typeof file === "string") {
          result.push(file);
          continue;
        }
        if (
          !(file instanceof File) ||
          !/^image\/(jpeg|png|webp|gif|avif|heic|heif)$/.test(file.type)
        )
          throw Error("Choose an image for the marked detail.");
        if (!session.uploaded.has(file)) {
          const upload = await session.client.upload(scope.projectId, file, {
            expectedRevision: session.revision,
          });
          session.revision = upload.revision;
          session.uploaded.set(file, upload.fileId);
        }
        result.push(session.uploaded.get(file));
      }
      return result;
    };
    const data = { ...body, routingVersion: scope.routingVersion };
    if (body.fileIds || files.length)
      data.fileIds = await ids([...(body.fileIds || []), ...files]);
    if (body.questions) {
      data.questions = [];
      for (const q of body.questions)
        data.questions.push({ ...q, fileIds: await ids(q.fileIds || []) });
    }
    return await session.client.write(
      scope.projectId,
      route(scope.itemId),
      "POST",
      data,
      session.revision,
    );
  } finally {
    session.busy = false;
  }
}
