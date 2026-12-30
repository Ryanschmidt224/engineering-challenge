import { featureVisibility } from "./feature-visibility.js";
import { checklistEditor } from "./change-checklist.js";
import { loadChanges, personName } from "./change-client.js";
import { appendPartTimeline } from "./part-timeline.js";
import { hasManufacturingDraft } from "./manufacturing/session.js";
import { conversationSection } from "./part-conversations.js";
import { releaseHref, releaseSource } from "./part-release-status.js";
import { editable } from "./project-editors.js";
import { revisionLetter } from "./project-presentation.js";
import {
  checkReleaseFile,
  releaseFileLimit,
  releaseSources,
} from "./release-sources.js";
import { checkbox, field, node } from "./workshop-ui.js";

export async function releaseDialog(ctx, item, source, trigger) {
  source ||= releaseSource(ctx, item);
  if (!source || source.archived)
    return ctx.notify("Open the original part to release a revision.");
  const { client, projectId } = ctx,
    draft = revisionLetter(item.revision_level || 1),
    next = revisionLetter((item.revision_level || 1) + 1),
    current = source.release;
  if (
    hasManufacturingDraft(client) ||
    client.hasPendingChanges ||
    trigger
      ?.closest(".project-part-page")
      ?.querySelector("[data-unsaved-page-edit]")
  ) {
    ctx.notify(
      "Save or cancel any unfinished edits before releasing the part.",
    );
    return;
  }
  if (!client.state.items.includes(item)) {
    ctx.notify(
      "Reopen the part and check the saved draft before releasing it.",
    );
    return;
  }
  const { production, team } = featureVisibility();
  const manufacturing = item.fields.manufacturing;
  if (manufacturing?.operations?.length && !manufacturing.workOrders) {
    ctx.notify(
      production
        ? "In Manufacturing, select Use work orders before releasing this part."
        : "In Manufacturing, select Save reusable setup before releasing this part.",
    );
    return;
  }
  let token = client.state.project.revision;
  let scope;
  if (trigger) trigger.disabled = true;
  try {
    scope = await loadChanges(ctx, item);
    if (
      scope.revision !== token ||
      token !== client.state.project.revision ||
      !client.state.items.includes(item) ||
      client.hasPendingChanges
    )
      throw Error(
        "Reopen the part to review the current draft before releasing.",
      );
  } catch (error) {
    ctx.notify(error.message);
    return;
  } finally {
    if (trigger) trigger.disabled = false;
  }
  const accepted = scope.records.filter(
    (record) => record.state === "accepted",
  );
  const needsDecision = scope.records.some((record) =>
    ["requested", "details"].includes(record.state),
  );
  if (!team && (needsDecision || accepted.length))
    return ctx.notify(
      "Turn on Team management in Website settings to finish pending changes before release.",
    );
  if (!accepted.length && needsDecision)
    return ctx.notify("Review the pending change requests before releasing.");
  if (
    accepted.length &&
    scope.fixedPersonId &&
    scope.fixedPersonId !== scope.ownerId
  )
    return ctx.notify(
      "The current part owner must confirm the release checklist.",
    );
  if (accepted.length && !scope.checklist)
    return ctx.notify("Reopen the part to load its release checklist.");
  const hold = needsDecision
    ? "Review the pending change requests before releasing."
    : accepted.some((record) => record.concerns.some((row) => !row.resolution))
      ? "Review the open concerns before releasing."
      : accepted.some((record) =>
            record.actions.some(
              (action) => action.due === "release" && !action.done,
            ),
          )
        ? "Finish the actions due before release."
        : "";
  const summary = (key) =>
    accepted
      .map((row) => row[key])
      .filter(Boolean)
      .join("\n");
  const what = field(
      "What changed",
      summary("what") || (current ? "" : "Initial release"),
      () => {},
      { type: "textarea", required: true },
    ),
    why = field("Why", summary("why"), () => {}, {
      type: "textarea",
      required: true,
    }),
    confirm = checkbox(
      (scope.checklist
        ? "Record " +
          personName(scope, scope.ownerId) +
          "’s approval and confirm release of revision "
        : "Confirm release of revision ") + draft,
      false,
      () => {},
    ),
    uploads = node("div", "", "part-release-uploads"),
    controls = [],
    copies = new WeakMap();
  what.lastChild.maxLength = why.lastChild.maxLength = 5000;
  what.lastChild.rows = why.lastChild.rows = 2;
  confirm.firstChild.required = true;
  function addFile(label, source = null) {
    const row = field(label, "", () => {}, {
      type: "file",
      required: !!source,
    });
    const input = row.lastChild;
    input.multiple = !source;
    if (source?.folder) input.accept = ".zip";
    controls.push({ input, source });
    uploads.append(row);
  }
  const live = releaseSources(item);
  uploads.append(
    node(
      "p",
      "Add issued drawings, CAD, CAM or software. Up to " +
        releaseFileLimit +
        " uploads, 20 MB each.",
      "muted",
    ),
  );
  if (live.length)
    uploads.append(
      node(
        "p",
        "Links and shortcuts can change. Upload a copy for each one, or a ZIP for a folder.",
      ),
    );
  for (const row of live)
    addFile(
      row.kind +
        " · " +
        row.name +
        (row.mode === "link" ? "" : " · " + row.mode) +
        (row.folder ? " (ZIP)" : ""),
      row,
    );
  if (live.length < releaseFileLimit) addFile("Issued files (optional)");
  else if (live.length > releaseFileLimit) {
    ctx.notify(
      "This part has " +
        live.length +
        " linked sources. Group them into at most " +
        releaseFileLimit +
        " files or folders before release.",
    );
    return;
  }

  const owner = {
    participantId: scope.ownerId,
    routingVersion: scope.routingVersion,
  };
  const saveChecklist = async (checklist) => {
    editor.uploadBusy(true);
    try {
      const result = await client.write(
        projectId,
        "/items/" + item.id + "/changes",
        "POST",
        {
          action: "checklist",
          changeId: scope.checklist.changeIds[0],
          ...owner,
          checklist,
        },
        token,
      );
      token = result.revision;
      editor.acceptOwnWrites(token);
    } finally {
      editor.uploadBusy(false);
    }
  };
  const checklist = scope.checklist
    ? checklistEditor(scope, saveChecklist, () => {
        confirm.firstChild.checked = false;
        editor.error.textContent = "";
      })
    : null;
  const collect = () => {
    if (hold) throw Error(hold);
    const files = controls.flatMap(({ input, source }) =>
      Array.from(input.files, (file) => ({ file, source })),
    );
    if (files.length > releaseFileLimit)
      throw Error("Choose at most " + releaseFileLimit + " files.");
    for (const { file, source } of files)
      checkReleaseFile(file.name, file.size, source);
    const whatChanged = what.lastChild.value.trim(),
      whyChanged = why.lastChild.value.trim();
    if (!whatChanged || !whyChanged) throw Error("Enter what changed and why.");
    if (whatChanged.length > 5000 || whyChanged.length > 5000)
      throw Error(
        "Summarize the changes and reasons in 5,000 characters each.",
      );
    return {
      whatChanged,
      whyChanged,
      files,
      approval: checklist ? { ...owner, checklist: checklist.collect() } : {},
    };
  };
  const save = async ({ whatChanged, whyChanged, files, approval }) => {
    const fileIds = [];
    try {
      for (const { file, source } of files) {
        if (!copies.has(file)) {
          const result = await client.upload(projectId, file, {
            releaseCopy: true,
            expectedRevision: token,
          });
          token = result.revision;
          copies.set(file, result.fileId);
        }
        const fileId = copies.get(file);
        fileIds.push(source ? { source: source.source, fileId } : fileId);
      }
      await client.write(
        projectId,
        "/items/" + item.id + "/releases",
        "POST",
        {
          occurrenceId: ctx.occurrenceId,
          whatChanged,
          whyChanged,
          fileIds,
          ...approval,
        },
        token,
      );
      ctx.notify(
        "Released revision " +
          draft +
          ". You are now editing draft " +
          next +
          ".",
      );
    } catch (error) {
      // Never adopt a newer token without seeing the exact draft being issued.
      if (error.status === 409)
        throw Error(
          error.message + " Reopen the part to review the latest draft.",
        );
      throw error;
    }
  };
  const editor = editable(
    ctx,
    "Release " + item.part_number + " · Revision " + draft,
    "Release revision " + draft,
    collect,
    save,
  );
  editor.fields.classList.add("part-release-edit");
  editor.fields.append(
    node(
      "p",
      "Save revision " +
        draft +
        " permanently and open draft " +
        next +
        ". Your name and the date are recorded.",
    ),
    ...(production && manufacturing?.operations?.length
      ? [
          node(
            "p",
            "Review each operation before running it. Existing orders keep their revision. Check affected work for a decision.",
            "muted",
          ),
        ]
      : []),
    what,
    why,
    uploads,
    ...(checklist ? [checklist.root] : []),
    ...(hold ? [node("p", hold, "error")] : []),
    confirm,
  );
}

export function appendReleaseHistory(ctx, item, panel) {
  const source = releaseSource(ctx, item);
  if (ctx.client.state.libraryLinks?.some((row) => row.item_id === item.id))
    return;
  if (source && !source.archived) {
    const block = node("div", "", "part-release-history"),
      line = node("div", "", "part-release-line"),
      action = window.BSUI.button(
        item.kind === "code" || !featureVisibility().production
          ? "Release revision"
          : "Release for manufacture",
        () => releaseDialog(ctx, item, source, action),
      );
    const canRelease = ctx.client.state.editing?.engineering !== false;
    action.dataset.pageEdit = "";
    if (source.release) {
      const current = node(
        "a",
        "Released " + revisionLetter(source.release.level),
      );
      current.href = releaseHref(source, source.release.releaseId);
      line.append(current);
    }
    line.append(
      node(
        "strong",
        "Working draft " + revisionLetter(item.revision_level || 1),
      ),
      ...(!canRelease || item.fields.assemblyConfig ? [] : [action]),
      node(
        "span",
        !canRelease
          ? "Engineering can release this draft."
          : item.fields.assemblyConfig
            ? "Release a numbered configuration from its own part page."
            : "Use Edit page to release this draft.",
        "muted part-release-help",
      ),
    );
    if (ctx.partId || !ctx.client.state.project.archived_at) block.append(line);
    panel.body.prepend(block);
    appendPartTimeline(ctx, item, panel, source);
    return;
  }
  panel.body.append(conversationSection(ctx, item));
}
