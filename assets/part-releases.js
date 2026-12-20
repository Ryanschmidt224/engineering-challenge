import { beginActivity } from "./activity-feedback.js";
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

function releaseDialog(ctx, item, source, trigger) {
  const { client, projectId } = ctx,
    draft = revisionLetter(item.revision_level || 1),
    next = revisionLetter((item.revision_level || 1) + 1),
    current = source.release;
  if (
    hasManufacturingDraft(client) ||
    client.hasPendingChanges ||
    trigger
      .closest(".project-part-page")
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
  const manufacturing = item.fields.manufacturing;
  if (manufacturing?.operations?.length && !manufacturing.workOrders) {
    ctx.notify(
      "In Manufacturing, select Use work orders before releasing this part.",
    );
    return;
  }
  const what = field(
      "What changed",
      current ? "" : "Initial release",
      () => {},
      { type: "textarea", required: true },
    ),
    why = field("Why", "", () => {}, { type: "textarea", required: true }),
    confirm = checkbox("Confirm release of revision " + draft, false, () => {}),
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

  const collect = () => {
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
    return { whatChanged, whyChanged, files };
  };
  let token = client.state.project.revision;
  const save = async ({ whatChanged, whyChanged, files }) => {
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
    ...(manufacturing?.operations?.length
      ? [
          node(
            "p",
            "Each operation needs approval before new work starts. Existing orders keep their revision.",
            "muted",
          ),
        ]
      : []),
    what,
    why,
    uploads,
    confirm,
  );
}

function releaseRow(source, row) {
  const link = node("a", "Released " + revisionLetter(row.level));
  link.href = releaseHref(source, row.releaseId);
  const line = node("div", "", "part-release-line"),
    details = node("div");
  line.append(
    link,
    node(
      "span",
      new Date(row.createdAt).toLocaleDateString() + " · " + row.releasedBy,
      "muted",
    ),
  );
  if (row.imported) line.append(node("strong", "Imported history"));
  else if (source.release?.releaseId === row.releaseId) {
    line.append(node("strong", "Current"));
    const pending = row.operations.filter((op) => !op.approvedAt).length;
    if (row.operations.length) {
      const reviews = node(
        "a",
        pending
          ? pending + (pending === 1 ? " review pending" : " reviews pending")
          : "All operations approved",
      );
      reviews.href = link.href + "#operation-reviews";
      line.append(reviews);
    }
  }
  details.append(line, node("p", row.whatChanged, "part-release-change"));
  return details;
}

export function appendReleaseHistory(ctx, item, panel) {
  const source = releaseSource(ctx, item);
  if (ctx.client.state.libraryLinks?.some((row) => row.item_id === item.id))
    return;
  if (source && !source.archived) {
    const block = node("div", "", "part-release-history"),
      line = node("div", "", "part-release-line"),
      action = window.BSUI.button(
        item.kind === "code" ? "Release revision" : "Release for manufacture",
        () => releaseDialog(ctx, item, source, action),
      );
    action.dataset.pageEdit = "";
    line.append(
      node(
        "strong",
        "Working draft " + revisionLetter(item.revision_level || 1),
      ),
      action,
      node(
        "span",
        "Use Edit page to release this draft.",
        "muted part-release-help",
      ),
    );
    if (ctx.partId || !ctx.client.state.project.archived_at) block.append(line);
    panel.body.append(block);
    const list = node("div", "", "part-release-list");
    block.append(list);
    let loaded = false;
    panel.root.addEventListener("toggle", async () => {
      if (loaded || !panel.root.open) return;
      loaded = true;
      const finish = beginActivity(list, "Loading released revisions…");
      try {
        const { releases } = await ctx.client.request(
          "/" + ctx.projectId + "/items/" + item.id + "/releases",
        );
        list.replaceChildren(...releases.map((row) => releaseRow(source, row)));
      } catch (error) {
        loaded = false;
        list.replaceChildren(node("p", error.message, "error"));
      } finally {
        finish();
      }
    });
  }
  panel.body.append(conversationSection(ctx, item));
}
