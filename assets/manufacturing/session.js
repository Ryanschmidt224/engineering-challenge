import { beginActivity } from "../activity-feedback.js";
import { emptyManufacturing, normalizeManufacturing } from "./model.js";

const drafts = new WeakMap();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const savedPlan = (item) => item?.fields?.manufacturing ?? emptyManufacturing();
const templatesFrom = (state) => {
  const overview = state.project.overview;
  return (
    (typeof overview === "string" ? JSON.parse(overview) : overview)
      ?.manufacturingTemplates ?? []
  );
};

export function hasManufacturingDraft(client) {
  return !!drafts.get(client)?.size;
}

export function manufacturingSession(ctx, item) {
  const { client, projectId, occurrenceId } = ctx;
  let cache = drafts.get(client);
  if (!cache) drafts.set(client, (cache = new Map()));
  const key = projectId + "/" + item.id;
  if (cache.has(key)) return cache.get(key);

  let base = savedPlan(item),
    pending,
    running,
    error;
  let generation = 0,
    committed = 0;
  const fresh = [],
    uploads = [];
  const draft = {
    plan: structuredClone(base),
    templates: templatesFrom(client.state),
    update() {},
    get busy() {
      return !!running;
    },
    get dirty() {
      return uploads.length > 0 || generation !== committed;
    },
    get error() {
      return error;
    },
    addTemplate(template) {
      fresh.push(template);
      draft.templates = [...draft.templates, template];
    },
    attachPhoto(file, apply) {
      uploads.push({ file, apply });
      return draft.save();
    },
    save(retry = false) {
      if (!retry) generation++;
      cache.set(key, draft);
      if (running || (error && !retry)) {
        draft.update();
        return running;
      }
      const finish = beginActivity(
        document.body,
        uploads.length ? "Uploading photo…" : "Saving manufacturing…",
      );
      running = Promise.resolve()
        .then(async () => {
          if (error?.status === 409 && retry) {
            const state = await client.load(projectId);
            const current = savedPlan(
              state.items.find((row) => row.id === item.id),
            );
            if (!same(current, base) && !same(current, pending?.plan))
              throw Error(
                "Manufacturing changed in another tab. Copy any edits you want to keep before reloading.",
              );
            // If the prior save reached the server, keep its original replay key.
            if (same(current, base)) pending = null;
            if (uploads.length) uploads[0].revision = undefined;
          }
          while (draft.dirty) {
            if (client.state?.project.id !== projectId)
              throw Error(
                "Return to this project and retry saving manufacturing.",
              );
            if (uploads.length && !pending) {
              const upload = uploads[0];
              upload.revision ??= client.state.project.revision;
              const { fileId } = await client.upload(projectId, upload.file, {
                expectedRevision: upload.revision,
              });
              upload.apply(fileId);
              uploads.shift();
            }
            pending ??= {
              plan: normalizeManufacturing(draft.plan),
              newTemplates: [...fresh],
              revision: client.state.project.revision,
              generation,
            };
            const result = await client.write(
              projectId,
              "/items/" + item.id + "/manufacturing",
              "PATCH",
              {
                plan: pending.plan,
                newTemplates: pending.newTemplates,
                occurrenceId,
              },
              pending.revision,
            );
            const current =
              client.state?.project.id === projectId ? client.state : null;
            if (current) {
              const saved = current.items.find((row) => row.id === item.id);
              if (saved) saved.fields.manufacturing = result.plan;
              const overview =
                typeof current.project.overview === "string"
                  ? JSON.parse(current.project.overview)
                  : current.project.overview;
              current.project.overview = {
                ...overview,
                manufacturingTemplates: result.templates,
              };
            }
            committed = pending.generation;
            base = result.plan;
            fresh.splice(0, pending.newTemplates.length);
            pending = null;
            draft.templates = [...result.templates, ...fresh];
            client.acknowledge(projectId);
          }
          error = null;
        })
        .catch((failure) => {
          error = failure;
          if (!failure.uncertain && failure.status !== 409) pending = null;
          if (failure.status === 401) ctx.signIn();
        })
        .finally(() => {
          running = null;
          if (!draft.dirty) cache.delete(key);
          finish();
          draft.update();
        });
      draft.update();
      return running;
    },
  };
  return draft;
}
