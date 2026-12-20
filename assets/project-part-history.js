import { controlledDraft } from "./part-release-status.js";
import { projectPhotoUrl } from "./project-photo-urls.js";
import { unplacedContext } from "./part-context.js";
import { revisionEventTitle, revisionLetter } from "./project-presentation.js";
import { readControl } from "./part-page-mode.js";
import { uploadPanel } from "./photo-editor.js";
import {
  normalizeCustomItem,
  normalizeOccurrence,
  diffProjectItems,
  formatRevisionValue,
} from "./project-item-model.js";
import { openHistoryEntryDialog } from "./history-entry-dialog.js";
import { partHelp } from "./part-help.js";
import { node } from "./workshop-ui.js";
import { savedPartView, configurationView } from "./project-information.js";

// Project history can include changes to children. The Parts editor keeps
// every query, including secondary panes, on its selected definition.
export function historyScope(ctx, scope) {
  if (!ctx.partsView) return { scope };
  if (!ctx.itemId) throw Error("Choose a part to view its history.");
  return { scope: ctx.itemId, itemOnly: "1" };
}
export function inHistoryScope(ctx, row) {
  return (
    !ctx.partsView ||
    (!!ctx.itemId &&
      row.item_id === ctx.itemId &&
      (!row.project_id || row.project_id === ctx.projectId))
  );
}

export function partHistoryPrompt(
  ctx,
  item,
  trigger,
  {
    archive = false,
    changes = {},
    path = null,
    scope = null,
    expectedRevision = ctx.client.state.project.revision,
    onOwnUpload = () => {},
    onComplete = () => {},
  } = {},
) {
  if (ctx.partsView && item.id !== ctx.itemId) return;
  let token = expectedRevision;
  const projectId = ctx.projectId;
  const archiveLabel = item.is_assembly
    ? "Archive subassembly"
    : "Archive part";
  const form = openHistoryEntryDialog({
    trigger,
    title: scope
      ? "Save instruction history"
      : archive
        ? archiveLabel
        : Object.keys(changes).length
          ? "Save as revision"
          : "Create a Revision",
    description: scope
      ? "Save a dated copy of this instruction and its entries, including photos and attachments."
      : archive
        ? partHelp.archive
        : Object.keys(changes).length
          ? partHelp.saveAsRevision
          : partHelp.revisions,
    submitLabel: scope
      ? "Save dated copy"
      : archive
        ? archiveLabel
        : "Save revision",
    archive,
    ui: window.BSUI,
    photoEditor: { uploadPanel },
    uploadPhoto: async (file) => {
      try {
        const result = await ctx.client.upload(projectId, file, {
          expectedRevision: token,
        });
        token = result.revision;
        onOwnUpload(token);
        return result.fileId;
      } catch (error) {
        offerSignin(error);
        throw error;
      }
    },
    onSave: async (entryDetails) => {
      try {
        await ctx.client.write(
          projectId,
          path ||
            (archive && ctx.occurrenceId
              ? "/occurrences/" + ctx.occurrenceId + "/archive"
              : "/items/" + item.id + (archive ? "/archive" : "/revisions")),
          "POST",
          {
            ...changes,
            ...(ctx.occurrenceId ? { occurrenceId: ctx.occurrenceId } : {}),
            entryDetails,
          },
          token,
        );
        const refreshed = archive
          ? ctx.partsView
            ? await ctx.openHistory(item.id, null, "archive")
            : await ctx.openArchive()
          : await ctx.refresh();
        if (refreshed === false)
          throw Error(
            "The change was saved but could not be reopened. Retry this same save to reopen it without creating another copy.",
          );
        onComplete();
      } catch (error) {
        offerSignin(error);
        if (
          error.status === 409 &&
          !form.body.querySelector("[data-revision-review]")
        ) {
          const review = node("div");
          review.dataset.revisionReview = "";
          review.append(
            window.BSUI.button("Review newer changes", async () => {
              try {
                const state = await ctx.client.load(projectId),
                  current = state.items.find((row) => row.id === item.id),
                  source =
                    ctx.partId &&
                    state.libraryItems?.find(
                      (row) =>
                        row.partId === ctx.partId &&
                        row.projectId === projectId &&
                        row.itemId === item.id,
                    ),
                  occurrence =
                    state.occurrences.find((row) =>
                      ctx.occurrenceId
                        ? row.id === ctx.occurrenceId
                        : row.item_id === item.id,
                    ) ||
                    (source && !source.occurrenceId
                      ? unplacedContext(item.id)
                      : null);
                if (
                  !current ||
                  !occurrence ||
                  (ctx.partId && !source) ||
                  (occurrence.removed_at !== null && !source?.detached)
                )
                  throw Error(
                    "This part is archived. Cancel and inspect History → Archive.",
                  );
                review.replaceChildren(
                  node(
                    "p",
                    "Your draft and explanation are retained. Review the current saved part before accepting its version.",
                  ),
                  configurationView(
                    {
                      snapshot: {
                        item: current,
                        occurrence: {
                          ...occurrence,
                          root: { name: state.project.name },
                        },
                      },
                    },
                    "Current saved part",
                    { includeBuild: !ctx.partsView },
                  ),
                );
                if (scope) {
                  const saved = state.steps.find((row) => row.id === scope.id),
                    parents = new Map(state.steps.map((row) => [row.id, row]));
                  for (let row = saved; row; row = parents.get(row.parent_id))
                    if (row.retired_at)
                      throw Error(
                        "Restore this instruction and its parent groups before saving.",
                      );
                  if (!saved) throw Error("Instruction no longer exists.");
                  review.append(
                    node("h3", "Current saved instruction"),
                    node("p", saved.title),
                    node("p", saved.body, "project-instruction-text"),
                  );
                  if (Object.keys(changes).length)
                    review.append(
                      node("h3", "Your instruction draft"),
                      node("p", changes.title),
                      node("p", changes.body, "project-instruction-text"),
                    );
                }
                if (changes.details) {
                  const details = normalizeCustomItem({
                      name: current.name,
                      short_name: current.short_name,
                      part_number: current.part_number,
                      kind: current.kind,
                      source: current.source,
                      is_tool: !!current.is_tool,
                      is_assembly: !!current.is_assembly,
                      fields: current.fields,
                    }),
                    build = normalizeOccurrence({
                      quantity: occurrence.quantity,
                      unit: occurrence.unit,
                      build_status: occurrence.build_status,
                      attention: !!occurrence.attention,
                      attention_note: occurrence.attention_note,
                      hidden: !!occurrence.hidden,
                    });
                  for (const change of diffProjectItems(
                    details,
                    changes.details,
                    build,
                    changes.build || build,
                  ))
                    review.append(
                      window.BSUI.fieldRow(
                        change.label,
                        formatRevisionValue(change.before) +
                          " saved → " +
                          formatRevisionValue(change.after) +
                          " in your draft",
                      ).root,
                    );
                }
                const reviewed = state.project.revision;
                review.append(
                  window.BSUI.button("Use newer version after review", () => {
                    token = reviewed;
                    onOwnUpload(token);
                    review.remove();
                    form.feedback.textContent =
                      "Newer version reviewed. Your draft and explanation are retained; save when ready.";
                  }),
                );
              } catch (problem) {
                form.feedback.textContent = problem.message;
              }
            }),
          );
          form.body.append(review);
        }
        throw error;
      }
    },
  });
  function offerSignin(error) {
    if (
      error.status !== 401 ||
      !ctx.signIn ||
      form.body.querySelector("[data-session-signin]")
    )
      return;
    const login = window.BSUI.button("Log in again", () => ctx.signIn());
    login.dataset.sessionSignin = "";
    form.body.append(login);
  }
  return form;
}

export function editSavedRevision(ctx, event, files, trigger, onSaved) {
  if (!inHistoryScope(ctx, event)) return;
  const projectId = ctx.projectId,
    initialDetails = event.payload.entryDetails || {},
    path = "/history/" + event.id;
  let token = ctx.client.state.project.revision;
  return openHistoryEntryDialog({
    trigger,
    title: "Edit revision",
    submitLabel: "Save changes",
    description:
      "Update the change description, reason, notes, or photos for this saved revision.",
    ui: window.BSUI,
    photoEditor: { uploadPanel },
    initialDetails,
    savedPhotos: (initialDetails.photos || []).map((id) => ({
      id,
      name: initialDetails.photoNames?.[id] || "",
      filename: files.find((file) => file.id === id)?.name || "Saved photo",
      url: projectPhotoUrl(projectId, id, "thumb"),
    })),
    uploadPhoto: async (file) => {
      const result = await ctx.client.upload(projectId, file, {
        expectedRevision: token,
      });
      token = result.revision;
      return result.fileId;
    },
    onSave: async (entryDetails) => {
      const saved = await ctx.client.write(
        projectId,
        path,
        "PATCH",
        {
          entryDetails,
          entryRevision: event.payload.entryRevision ?? null,
        },
        token,
      );
      const current = {
        ...event,
        summary: saved.entryDetails.whatChanged,
        payload: {
          ...event.payload,
          entryDetails: saved.entryDetails,
          entryRevision: saved.entryRevision,
        },
      };
      if ((await onSaved(current, saved.photoFiles)) === false)
        throw Error(
          "Saved, but the revision could not be reopened. Retry this same save.",
        );
      ctx.client.acknowledge(projectId);
    },
  });
}

export function revisionsHistory() {
  return window.BSUI.section({
    title: "Revisions / History",
    role: "revisions-history",
  });
}

export async function partRevisions(
  ctx,
  item,
  { title = "Revisions", lazy = false } = {},
) {
  const managed = controlledDraft(ctx, item);
  const section = window.BSUI.section({
      title: managed ? "Earlier draft revisions" : title,
      role: "part-revisions",
      count: lazy ? null : 0,
      countLabel: ["saved", "saved"],
      tooltip: managed
        ? "Copies saved before the first release."
        : partHelp.revisions,
    }),
    list = node("div"),
    message = node("p");
  message.setAttribute("role", "status");
  if (
    !managed &&
    !ctx.client.state.libraryLinks?.some((row) => row.item_id === item.id)
  ) {
    const create = window.BSUI.button("Create a Revision", () =>
      partHistoryPrompt(ctx, item, create),
    );
    window.BSUI.sectionActions(section.body, { primary: create });
    section.body.append(
      node(
        "p",
        "Working revision " + revisionLetter(item.revision_level || 1),
        "muted",
      ),
    );
  }
  section.body.append(list, message);
  let cursor = null,
    loading = false,
    initialLoaded = false;
  const seen = new Set();
  const load = async () => {
    if (loading) return;
    loading = true;
    more.disabled = true;
    try {
      const query = new URLSearchParams({
          ...historyScope(ctx, item.id),
          type: "revisions",
          limit: "50",
          ...(cursor ? { cursor } : {}),
        }),
        result = await ctx.client.request(
          "/" + ctx.projectId + "/history?" + query,
        );
      cursor = result.nextCursor;
      section.setCount(result.total);
      initialLoaded = true;
      for (const event of result.entries) {
        if (!inHistoryScope(ctx, event) || seen.has(event.id)) continue;
        seen.add(event.id);
        const title = revisionEventTitle(event) || "Earlier copy",
          entry = window.BSUI.section({ title, role: "part-revision" }),
          date = node(
            "time",
            event.created_at.slice(0, 10),
            "ui-revision-date",
          ),
          changed = node(
            "span",
            event.payload.entryDetails?.whatChanged || event.summary || "",
            "ui-revision-change",
          );
        date.dateTime = event.created_at;
        entry.count.remove();
        entry.aside.remove();
        entry.header.classList.add("ui-revision-header");
        entry.header.append(date, changed);
        list.append(entry.root);
        let loaded = false,
          busy = false;
        entry.root.addEventListener("toggle", async () => {
          if (!entry.root.open || loaded || busy) return;
          busy = true;
          try {
            const saved = await ctx.client.request(
              "/" + ctx.projectId + "/history/" + event.id,
            );
            if (!inHistoryScope(ctx, saved.event))
              throw Error("This revision belongs to a different part.");
            const render = (current, files) => {
              const edit = window.BSUI.button("Edit revision", () =>
                editSavedRevision(ctx, current, files, edit, render),
              );
              changed.textContent =
                current.payload.entryDetails?.whatChanged ??
                current.summary ??
                "";
              entry.body.replaceChildren();
              window.BSUI.sectionActions(entry.body, { primary: edit });
              entry.body.append(
                savedPartView(
                  ctx,
                  current,
                  saved.configurations.find(
                    (row) => row.id === current.payload.before,
                  ),
                ),
              );
            };
            render(saved.event, saved.attachments);
            loaded = true;
          } catch (error) {
            entry.body.replaceChildren(node("p", error.message));
          } finally {
            busy = false;
          }
        });
      }
      list.append(more);
      more.hidden = !cursor;
    } catch (error) {
      message.textContent = error.message;
    } finally {
      loading = false;
      more.disabled = false;
    }
  };
  const more = readControl(
    window.BSUI.button("Load earlier revisions", () => load()),
  );
  more.hidden = true;
  if (lazy)
    section.root.addEventListener("toggle", () => {
      if (section.root.open && !initialLoaded) void load();
    });
  else await load();
  return section.root;
}
