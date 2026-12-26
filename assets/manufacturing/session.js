import { beginActivity } from "../activity-feedback.js";
import { advanceTask } from "../task-client.js";
import {
  hasOpenBuild,
  newManufacturingSetup,
  normalizeManufacturing,
  productionSetup,
} from "./model.js";

const drafts = new WeakMap();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const savedPlan = (item) =>
  item?.fields?.manufacturing ?? newManufacturingSetup();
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

export function manufacturingSession(ctx, item, resume) {
  const { client, projectId, occurrenceId } = ctx;
  let cache = drafts.get(client);
  if (!cache) drafts.set(client, (cache = new Map()));
  const key = projectId + "/" + item.id;
  if (cache.has(key)) return cache.get(key);

  let base = savedPlan(item),
    pending,
    running,
    taskAttempt,
    error;
  let generation = 0,
    committed = 0;
  const fresh = [],
    uploads = [];
  const draft = {
    // Upgrade old empty or finished plans on the next edit, never on a read.
    // A returning batch still needs its final handoff and timeline.
    plan:
      base.workOrders ||
      hasOpenBuild(base) ||
      (resume?.batch && base.operations.some((op) => op.progress))
        ? structuredClone(base)
        : productionSetup(base),
    get needsSetupSave() {
      return draft.plan.workOrders && !base.workOrders;
    },
    templates: templatesFrom(client.state),
    update() {},
    advancing: false,
    get busy() {
      return !!running || draft.advancing;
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
    async advance(op, action) {
      if (draft.busy || draft.dirty || error || client.hasPendingChanges)
        throw Error("Finish saving before recording progress.");
      const state = client.state;
      const saved = state?.items.find((row) => row.id === item.id);
      if (
        state?.project.id !== projectId ||
        !saved ||
        !same(savedPlan(saved), base) ||
        !draft.plan.operations.includes(op)
      )
        throw Error("Reload this part before recording progress.");
      const revision = state.project.revision;
      // A lost response must be replayable even for an undo, which could
      // otherwise roll back two stages of an outside operation.
      if (
        taskAttempt?.revision !== revision ||
        taskAttempt.opId !== op.id ||
        taskAttempt.action !== action
      )
        taskAttempt = {
          projectId,
          itemId: item.id,
          occurrenceId,
          opId: op.id,
          action,
          revision,
          operationId: crypto.randomUUID(),
        };
      draft.advancing = true;
      cache.set(key, draft);
      draft.update();
      try {
        const result = await advanceTask(
          taskAttempt,
          action,
          undefined,
          taskAttempt.operationId,
        );
        if (!result.revision || !Object.hasOwn(result, "progress"))
          throw Error("Reload the part to check its progress.");
        if (!client.acceptRevision(projectId, revision, result.revision))
          throw Error("Progress recorded. Reload this part to see the change.");
        const current = client.state.items.find((row) => row.id === item.id);
        base = savedPlan(current);
        // Keep both the live draft and the saved snapshot current without
        // replacing any other fields in either copy.
        for (const row of [
          op,
          base.operations.find((row) => row.id === op.id),
        ]) {
          row.assigneeId = result.assigneeId;
          if (result.progress) row.progress = structuredClone(result.progress);
          else delete row.progress;
        }
        taskAttempt = null;
      } finally {
        draft.advancing = false;
        if (draft.dirty) draft.save(true);
        else cache.delete(key);
        draft.update();
      }
    },
    save(retry = false) {
      if (!retry) generation++;
      cache.set(key, draft);
      if (draft.busy || (error && !retry)) {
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
              checks: new Map(
                draft.plan.operations
                  .filter((op) => op.specs?.verify || op.specs?.verified)
                  .map((op) => [op.id, JSON.stringify(op.specs)]),
              ),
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
                includesTiming: true,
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
            // The server supplies the verifier and time. Do not overwrite
            // a field edit or an unchecked verification made during this save.
            for (const op of draft.plan.operations) {
              if (!op.specs) continue;
              if (
                !pending.checks.has(op.id) ||
                pending.checks.get(op.id) !== JSON.stringify(op.specs)
              )
                continue;
              const stamped = result.plan.operations.find(
                (row) => row.id === op.id,
              )?.specs?.verified;
              delete op.specs.verify;
              if (stamped) op.specs.verified = structuredClone(stamped);
              else delete op.specs.verified;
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
