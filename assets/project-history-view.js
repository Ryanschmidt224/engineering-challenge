import { button } from "./ui.js";
import { featureVisibility } from "./feature-visibility.js";
import { reviewStatus } from "./operation-review.js";
import { changeHref } from "./change-client.js";
import { conversationEntry } from "./part-conversations.js";
import { releaseHref, releaseSource } from "./part-release-status.js";
import { beginActivity } from "./activity-feedback.js";
import { unusedProjectDeleteControl } from "./project-unused-delete.js";
import { linkedDeleteControl } from "./catalog-unused-delete.js";
import { readControl } from "./part-page-mode.js";
import {
  partLabel,
  recordLabels,
  cadFileLabel,
  revisionLetter,
  revisionEventTitle,
} from "./project-presentation.js";
import {
  information,
  configurationView,
  fileLink,
  savedPartView,
  buildContextView,
  recordVersionView,
} from "./project-information.js";
import { node, field, actions, listCard } from "./workshop-ui.js";
import { formatRevisionValue } from "./project-item-model.js";
import { recordPrompts } from "./project-record-model.js";
import { projectHelp } from "./project-help.js";
import { initSplitPanes } from "./split-panes.js";
import { editRecord, confirmAction } from "./project-editors.js";
import { instructionTree } from "./project-instruction-model.js";
import { savedComparison } from "./project-history-comparison.js";
import {
  editSavedRevision,
  historyScope,
  inHistoryScope,
} from "./project-part-history.js";
export const eventLabels = {
  ...recordLabels,
  instruction_revision: "Instruction history",
  record_edited: "Record edited",
  part_renumbered: "Part number changed",
  component_parent: "First component added",
  part_linked: "Linked to original",
  software_source_removed: "Software source removed",
  revision: "Revision",
  archived: "Archived",
  cad_model: "CAD models",
  cad_sent: "Vendor history",
  conversation: "Change log",
  part_change: "Part change",
  part_change_imported: "Imported change history",
  part_released: "Released revision",
  part_release_imported: "Imported release history",
  operation_review: "Manufacturing review",
  operation_review_imported: "Imported review history",
  operation_instructions: "Shop instructions revised",
  operation_instructions_imported: "Imported shop instructions",
  operation_approved: "Manufacturing review",
  operation_approval_imported: "Imported review history",
  file_replaced: "File change",
  removed: "Removed",
  restored: "Restored",
  step_retired: "Step archived",
  step_restored: "Step restored",
};

function entryCard(entry, select) {
  const row = readControl(listCard("", select));
  row.append(
    node(
      "strong",
      entry.type === "instruction_revision"
        ? "Instruction saved" +
            (entry.payload.source?.step_title
              ? ": " + entry.payload.source.step_title
              : "")
        : entry.type === "file_replaced"
          ? cadFileLabel(entry.display_title || entry.title)
          : revisionEventTitle(entry),
    ),
    node(
      "small",
      (eventLabels[entry.display_type || entry.type] || entry.type) +
        " · " +
        (entry.source_name || ""),
    ),
    node(
      "span",
      entry.type === "file_replaced"
        ? cadFileLabel(entry.outcome || entry.summary || "")
        : entry.outcome || entry.summary || "",
    ),
    node("small", new Date(entry.created_at).toLocaleString()),
  );
  row.dataset.eventId = entry.id;
  return row;
}
// Show the specific action as recorded. A copied archive has no authority
// to direct the visitor to a live request, even if the original ID exists.
function changeEvidence(ctx, event, attachments) {
  const change = event.payload.record;
  const entry = change.history.at(-1);
  const source =
    event.type === "part_change" && releaseSource(ctx, { id: event.item_id });
  const open = node("a", "Open part change");
  if (featureVisibility().team && source?.partId)
    open.href = changeHref(source.partId, { change: change.id });
  const evidence = [
    ["Recorded", new Date(event.created_at).toLocaleString()],
    ["Participant", entry.participantName],
    ["Recorded by", event.payload.recordedBy || entry.recordedByName],
    [
      "At request",
      (change.releaseId ? "Released " : "Draft ") +
        revisionLetter(change.level),
    ],
    ["Issued revision", revisionLetter(change.issuedLevel)],
    ["Change", change.what],
    ["Why", change.why],
    ["Note", entry.note],
    ["Action", change.actions.find((row) => row.id === entry.actionId)?.text],
    [
      "Decision",
      entry.resolution === "adjust"
        ? "Adjust the plan"
        : entry.resolution === "proceed"
          ? "Proceed as planned"
          : null,
    ],
  ];
  if (entry.action === "inquiry" || entry.action === "reply") {
    const shared = change.history[0].question ? change.history[0] : null;
    if (shared)
      evidence.push(
        ["Question", shared.question !== shared.what ? shared.question : null],
        ["Dimensions", shared.dimensions],
        ["Operation", shared.operation],
        ["Sent to", change.questions.map((q) => q.personName).join(", ")],
      );
    for (const q of change.questions) {
      if (entry.action === "reply" && entry.questionId !== q.id) continue;
      if (!shared)
        evidence.push(
          ["Question for", q.personName],
          ["Question", q.question],
          ["Dimensions", q.dimensions],
        );
      const answer = entry.action === "reply" && q.messages[entry.messageIndex];
      if (answer)
        evidence.push(
          [
            "Reply",
            {
              none: "No changes needed",
              changes: "Changes expected",
              info: "More information requested",
              response: "Details provided",
              ask: "Follow-up question",
            }[answer.answer],
          ],
          ["Message", answer.note],
          ["Work needed", answer.work],
          [
            "Work time",
            answer.duration != null
              ? answer.duration + " " + answer.unit
              : null,
          ],
          ["Additional workdays", answer.days],
          ["Proposed alternative", answer.alternative],
        );
    }
  }
  for (const file of attachments) evidence.push(["Image", fileLink(ctx, file)]);
  if (open.href) evidence.push(["Request", open]);
  return information(eventLabels[event.type], evidence);
}
export async function showEvent(ctx, id, container) {
  const detail = await ctx.client.request(
      "/" + ctx.projectId + "/history/" + id,
    ),
    { event, record, configurations, attachments, recordContext } = detail,
    body = node("div", "", "project-stack");
  if (!inHistoryScope(ctx, event) || (record && !inHistoryScope(ctx, record)))
    throw Error("This entry belongs to a different part.");
  body.append(
    node(
      "h2",
      record?.title ||
        (event.type === "instruction_revision"
          ? "Instruction saved" +
            (event.payload.source?.step_title
              ? ": " + event.payload.source.step_title
              : "")
          : event.type === "file_replaced"
            ? cadFileLabel(event.title)
            : revisionEventTitle(event)),
    ),
    node(
      "p",
      (eventLabels[record?.type || event.type] || event.type) +
        " · " +
        (event.payload.source?.name || ""),
      "muted",
    ),
  );
  if (["part_change", "part_change_imported"].includes(event.type)) {
    body.append(changeEvidence(ctx, event, attachments));
    container.replaceChildren(body);
    return detail;
  }
  const released = ["part_released", "part_release_imported"].includes(
    event.type,
  );
  const reviewed = [
    "operation_review",
    "operation_review_imported",
    "operation_instructions",
    "operation_instructions_imported",
    "operation_approved",
    "operation_approval_imported",
  ].includes(event.type);
  if (released || reviewed) {
    const data = event.payload;
    const source = releaseSource(ctx, { id: event.item_id });
    const releaseId = released ? event.id : data.releaseId;
    const open = node("a", "View released revision");
    if (source && releaseId)
      open.href =
        releaseHref(source, releaseId) +
        (reviewed && featureVisibility().production
          ? "&opId=" + encodeURIComponent(data.opId) + "#operation-reviews"
          : "");
    body.append(
      information(eventLabels[event.type], [
        ["Recorded", new Date(event.created_at).toLocaleString()],
        ["Released by", data.releasedBy],
        ["What changed", data.whatChanged],
        ["Why", data.whyChanged],
        ["Operation", data.title],
        ["Review", reviewed && data.status ? reviewStatus(data) : null],
        ["Reviewed by", data.reviewedBy || data.approvedBy],
        [
          "Recorded by",
          data.recordedBy ||
            (data.reviewedBy && data.approvedBy !== data.reviewedBy
              ? data.approvedBy
              : null),
        ],
        ["Instructions", revisionLetter(data.instructionLevel)],
        ["Shop instructions", data.instructionText],
        ["Review note", data.note],
        ["Revision", open.href ? open : null],
      ]),
    );
    container.replaceChildren(body);
    return detail;
  }
  if (record) {
    body.append(
      node("p", projectHelp.testedConfiguration),
      ...(record.type === "change_note"
        ? [node("p", projectHelp.changeRecord)]
        : []),
      recordVersionView(
        ctx,
        {
          ...record,
          fileIds: [...new Set(attachments.map((file) => file.id))],
        },
        "Record",
        attachments,
      ),
    );
    if (record.step_snapshot)
      body.append(
        information("Step when recorded", [
          ["Title", record.step_snapshot.title],
          ["Instructions", record.step_snapshot.body],
        ]),
      );
    const occurrence = ctx.client.state.occurrences.find(
      (row) => row.item_id === event.item_id,
    );
    if (occurrence?.removed_at === null)
      body.append(
        button("Edit entry", () =>
          editRecord({ ...ctx, itemId: event.item_id }, { record }),
        ),
      );
  }
  if (event.type === "conversation")
    body.append(
      conversationEntry(event, releaseSource(ctx, { id: event.item_id })),
    );
  if (event.type === "cad_model") {
    const saved = event.payload;
    body.append(
      information("Saved model", [
        ["Model", saved.name],
        ["Source file", saved.original],
        ["Revision", saved.revision],
        ["Saved by", saved.savedBy],
        ["Change", saved.change],
        ["Review", saved.reason],
      ]),
    );
  }
  if (event.type === "cad_sent") {
    const packet = event.payload;
    body.append(
      information("Vendor history", [
        ["Date sent", packet.sent],
        ["Vendor", packet.vendor],
        ["PO number", packet.po],
        ["Revision", packet.revision],
        ["Sent by", packet.sender],
        ["Notes", packet.notes],
      ]),
    );
  }
  if (event.payload.record_edit) {
    const edit = event.payload.record_edit;
    body.append(
      recordVersionView(ctx, edit.before, "Before edit", attachments),
      recordVersionView(ctx, edit.after, "After edit", attachments),
      information("Edit information", [["Edited by", event.payload.actor_id]]),
    );
    if (event.payload.step_snapshot)
      body.append(
        information("Step when recorded", [
          ["Title", event.payload.step_snapshot.title],
          ["Instructions", event.payload.step_snapshot.body],
        ]),
      );
  }
  if (event.payload.record_structure) {
    const { before, after } = event.payload.record_structure;
    body.append(
      information("Entry location changed", [
        ["Previous parent entry", before.parent_title || "Top-level entry"],
        ["New parent entry", after.parent_title || "Top-level entry"],
      ]),
    );
  }
  const savedDesign = (id) =>
    configurations.find((config) => config.id === id)?.snapshot ||
    event.payload.snapshot;
  if (recordContext)
    body.append(
      buildContextView(
        recordContext,
        recordContext.legacy
          ? "Build context from legacy snapshot"
          : "Build context when recorded",
        savedDesign(record?.configuration_id || event.payload.configuration_id),
      ),
    );
  const build = event.payload.build_context;
  if (build?.before && build?.after) {
    if (JSON.stringify(build.before) === JSON.stringify(build.after))
      body.append(
        buildContextView(
          build.after,
          "Build context at change",
          savedDesign(event.payload.after),
        ),
      );
    else
      body.append(
        buildContextView(
          build.before,
          "Build context before revision",
          savedDesign(event.payload.before),
        ),
        buildContextView(
          build.after,
          "Build context after revision",
          savedDesign(event.payload.after),
        ),
      );
  }
  if (event.type === "revision") {
    const edit = button("Edit revision", () =>
      editSavedRevision(ctx, event, attachments, edit, () => ctx.refresh()),
    );
    body.append(edit);
  }
  if (event.payload.snapshot) {
    const deletion = linkedDeleteControl(
      "Delete revision",
      "Cannot delete because this saved revision is linked to the part’s history.",
    );
    deletion.dataset.pageEdit = "";
    body.append(deletion);
    const comparison = savedComparison(ctx, event);
    if (comparison) body.append(comparison);
    body.append(savedPartView(ctx, event));
  } else if (event.type === "revision" && event.payload.entryDetails) {
    body.append(savedPartView(ctx, event));
  }
  if (event.payload.file_id) {
    const file = ctx.client.state.files.find(
      (file) => file.id === event.payload.file_id,
    );
    if (file)
      body.append(information("CAD files", [["File", fileLink(ctx, file)]]));
  }
  const visibleChanges = event.payload.changes?.filter(
    (change) =>
      change.key !== "build.hidden" &&
      !(
        savedDesign(event.payload.after)?.item?.kind === "code" &&
        ["build.quantity", "build.unit"].includes(change.key)
      ),
  );
  if (visibleChanges?.length)
    body.append(
      information(
        "What changed",
        visibleChanges.map((change) => [
          change.label,
          formatRevisionValue(change.before) +
            " → " +
            formatRevisionValue(change.after),
        ]),
      ),
    );
  if (event.payload.reason || event.payload.label)
    body.append(
      information("Revision information", [
        ["Reason", event.payload.reason],
        ["Label", event.payload.label],
      ]),
    );
  if (event.payload.path)
    body.append(
      information("Original location", [
        ["Project", event.payload.path.root.name],
        ["Item", event.payload.path.item.name],
        ["Step", event.payload.path.step?.title],
      ]),
    );
  for (const config of configurations) {
    const section = window.BSUI.section({
      title:
        config.id === event.payload.before && config.id === event.payload.after
          ? "Design configuration (unchanged)"
          : config.id === event.payload.before
            ? event.type === "part_renumbered"
              ? "Before number change"
              : event.type === "part_linked"
                ? "Before linking"
                : event.type === "software_source_removed"
                  ? "Before removal"
                  : "Before revision"
            : config.id === event.payload.after
              ? event.type === "part_renumbered"
                ? "After number change"
                : event.type === "part_linked"
                  ? "Original part"
                  : event.type === "software_source_removed"
                    ? "After removal"
                    : "After revision"
              : "Configuration when recorded",
      open: !!record,
    });
    section.body.append(
      configurationView(config, undefined, {
        includeBuild: !recordContext && !build,
      }),
    );
    if (config.snapshot.file) {
      const file = ctx.client.state.files.find(
        (file) => file.id === config.snapshot.file.id,
      );
      if (file) section.body.append(fileLink(ctx, file));
    }
    body.append(section.root);
  }
  if (attachments.length && !event.payload.record_edit && !record)
    body.append(
      information(
        "Attachments",
        attachments.map((file) => ["File", fileLink(ctx, file)]),
      ),
    );
  body.append(
    node(
      "small",
      "Recorded " + new Date(event.created_at).toLocaleString(),
      "muted",
    ),
  );
  container.replaceChildren(body);
  return detail;
}
function currentSnapshot(ctx, item) {
  const occurrence = ctx.client.state.occurrences.find(
    (row) => row.item_id === item.id,
  );
  return {
    snapshot: {
      item,
      occurrence: {
        ...occurrence,
        root: { name: ctx.client.state.project.name },
      },
    },
  };
}
async function showRemoved(ctx, entry, container) {
  const state = ctx.client.state,
    item = state.items.find((row) => row.id === entry.item_id),
    step = entry.kind === "step" ? entry : null,
    occurrence = state.occurrences.find((row) =>
      entry.occurrenceId
        ? row.id === entry.occurrenceId
        : row.item_id === item.id,
    ),
    path = step?.retired_path || occurrence.removed_path;
  const archived = !step
    ? await ctx.client.request(
        "/" +
          ctx.projectId +
          "/history?" +
          new URLSearchParams({
            ...historyScope(ctx, item.id),
            type: "archives",
            occurrence: occurrence.id,
            limit: "1",
          }),
      )
    : null;
  const saved = archived?.entries.find((row) => inHistoryScope(ctx, row));
  const frozen = saved?.payload.snapshot;
  const body = node("div", "", "project-stack");
  body.append(
    node("h2", step ? step.title : item.name),
    information("Original location", [
      ["Project", path?.root.name],
      ["Item", path?.item.name],
      ["Step", path?.step?.title],
    ]),
    ...(frozen
      ? [savedPartView(ctx, saved)]
      : [
          configurationView(
            currentSnapshot(ctx, item),
            "Archived item details",
          ),
        ]),
  );
  const instructions = instructionTree(
      state.steps.filter((row) => row.item_id === item.id),
    ),
    steps = step
      ? instructions.subtree(step.id)
      : [...instructions.byId.values()],
    scopedRecords = state.records.filter(
      (row) =>
        row.item_id === item.id &&
        (!step || steps.some((scope) => scope.id === row.step_id)),
    );
  for (const row of frozen ? [] : steps)
    body.append(
      information(row.title, [
        ["Instructions", row.body],
        ["Archive reason", row.archive_reason],
      ]),
    );
  for (const record of frozen ? [] : scopedRecords)
    body.append(
      recordVersionView(
        ctx,
        {
          ...record,
          fileIds: state.file_links
            .filter((link) => link.record_id === record.id && link.active)
            .map((link) => link.file_id),
        },
        record.title,
        state.files,
      ),
    );
  const fileIds = new Set(
    state.file_links
      .filter(
        (link) =>
          link.item_id === item.id ||
          state.records.some(
            (record) =>
              record.item_id === item.id && link.record_id === record.id,
          ),
      )
      .map((link) => link.file_id),
  );
  for (const file of frozen
    ? []
    : state.files.filter((file) => fileIds.has(file.id)))
    body.append(fileLink(ctx, file));
  // Placement restoration/deletion changes the project build. Keep those
  // actions in Projects, while instruction history stays editable here.
  if (ctx.partsView && !step) {
    container.replaceChildren(body);
    return;
  }
  const canRestore =
    !step ||
    (occurrence.removed_at === null &&
      (!step.parent_id ||
        instructions.active(instructions.byId.get(step.parent_id))));
  if (canRestore)
    body.append(
      button(step ? "Restore step…" : "Restore to build…", async () => {
        try {
          if (step) {
            confirmAction(
              ctx,
              "Restore step",
              'Restore "' + step.title + '" to ' + item.name + "?",
              "Restore step",
              (token) =>
                ctx.client.write(
                  ctx.projectId,
                  "/steps/" + step.id + "/restore",
                  "POST",
                  {},
                  token,
                ),
            );
            return;
          }
          const preview = await ctx.client.request(
            "/" +
              ctx.projectId +
              "/occurrences/" +
              occurrence.id +
              "/restore-preview",
          );
          confirmAction(
            ctx,
            "Restore to build",
            "Destination: " +
              preview.root.name +
              ". " +
              (preview.conflicts.join(" ") ||
                "The item keeps its ID, part number, records and files."),
            "Restore to build",
            (token) =>
              ctx.client.write(
                ctx.projectId,
                "/occurrences/" + occurrence.id + "/restore",
                "POST",
                {},
                token,
              ),
          );
        } catch (error) {
          ctx.notify(error.message);
        }
      }),
    );
  else
    body.append(
      node("p", "Restore the parent item before restoring this step."),
    );
  const deletion = unusedProjectDeleteControl(
    { ...ctx, itemId: item.id, occurrenceId: occurrence.id },
    {
      path: step ? "/steps/" + step.id : "/occurrences/" + occurrence.id,
      title: step ? step.title : item.name,
      label: step ? "Delete step" : "Delete item",
      placement: !step,
      instruction: !!step,
    },
  );
  body.append(deletion);
  container.replaceChildren(body);
}
export function createHistoryView(ctx, memo) {
  const part = ctx.partsView
    ? ctx.client.state.items.find((row) => row.id === ctx.itemId)
    : null;
  if (ctx.partsView && !part)
    return node("p", "Choose a part to view its history.");
  if (ctx.partsView && memo.scope !== ctx.itemId)
    Object.assign(memo, {
      scope: ctx.itemId,
      entries: [],
      cursor: null,
      selected: null,
      detailOpen: false,
      scroll: 0,
      pageScroll: 0,
    });
  memo.archiveType ||= "all";
  memo.detailOpen ??= !!memo.selected;
  const root = node("div", "", "project-stack"),
    toolbar = node("div", "", "actions project-toolbar"),
    status = node("p", "", "ui-status"),
    retry = button("Retry history", () => load(retryMore)),
    panes = node("div", "", "project-panes project-history-panes"),
    list = node("div", "", "project-history-list"),
    detail = node("div", "", "project-history-detail");
  status.setAttribute("role", "status");
  status.dataset.historyStatus = "";
  retry.hidden = true;
  list.setAttribute("role", "region");
  list.setAttribute("aria-label", "History entries");
  detail.setAttribute("role", "region");
  detail.setAttribute("aria-label", "History entry");
  panes.append(list, detail);
  root.append(toolbar, status, retry, panes);
  let requestNumber = 0,
    selectionNumber = 0,
    retryMore = false;
  const visible = () => list.offsetParent !== null;
  const saveScroll = () => {
    if (visible() && list.childElementCount) memo.scroll = list.scrollTop;
  };
  list.addEventListener("scroll", saveScroll);
  const markSelection = () => {
    for (const row of list.querySelectorAll("[data-event-id]"))
      row.setAttribute(
        "aria-pressed",
        String(row.dataset.eventId === memo.selected),
      );
  };
  const restoreScroll = () =>
    requestAnimationFrame(() => {
      if (root.isConnected && !memo.detailOpen) {
        list.scrollTop = memo.scroll || 0;
        window.scrollTo(0, memo.pageScroll || 0);
      }
    });
  const back = () => {
    ++selectionNumber;
    memo.detailOpen = false;
    delete panes.dataset.detailOpen;
    detail.replaceChildren();
    list.scrollTop = memo.scroll || 0;
    list
      .querySelector('[data-event-id="' + memo.selected + '"]')
      ?.focus({ preventScroll: true });
    restoreScroll();
  };
  const select = async (entry, { focus = true, capture = true } = {}) => {
    const id = typeof entry === "string" ? entry : entry.id,
      ticket = ++selectionNumber;
    if (capture && visible()) {
      saveScroll();
      memo.pageScroll = window.scrollY;
    }
    memo.selected = id;
    memo.detailOpen = true;
    markSelection();
    panes.dataset.detailOpen = "true";
    detail.replaceChildren();
    const finishActivity = beginActivity(detail, "Loading history entry…");
    try {
      const pending = node("div"),
        loaded =
          memo.mode === "archive"
            ? (await showRemoved(ctx, entry, pending), null)
            : await showEvent(ctx, id, pending);
      if (
        ticket !== selectionNumber ||
        memo.selected !== id ||
        !root.isConnected
      )
        return;
      const controls = actions(button("Back to history", back)),
        item = loaded?.event.item_id || entry.item_id;
      if (item && !ctx.partsView)
        controls.append(
          button("Open part", () => ctx.navigate(ctx.projectId, item), {
            variant: "quiet",
          }),
        );
      detail.replaceChildren(controls, ...pending.childNodes);
      detail.dataset.eventId = id;
      const heading = detail.querySelector("h2");
      heading?.setAttribute("tabindex", "-1");
      if (focus) heading?.focus({ preventScroll: true });
    } catch (error) {
      if (ticket !== selectionNumber || !root.isConnected) return;
      const message = node("p", error.message);
      message.setAttribute("role", "alert");
      detail.replaceChildren(
        button("Back to history", back),
        message,
        button("Retry entry", () => select(entry)),
      );
    } finally {
      finishActivity();
    }
  };
  const more = button("Load more", () => load(true));
  function archivedEntries() {
    const state = ctx.client.state;
    let entries = [
      ...state.occurrences
        .filter(
          (row) =>
            row.removed_at !== null &&
            (!row.archive_group_id ||
              state.archive_groups.find(
                (group) => group.id === row.archive_group_id,
              )?.root_occurrence_id === row.id),
        )
        .map((row) => {
          const item = state.items.find((item) => item.id === row.item_id);
          return {
            ...row,
            id: "occurrence-" + row.id,
            occurrenceId: row.id,
            kind: "item",
            title: item.name,
            summary: item.is_assembly
              ? "Archived subassembly"
              : "Archived part",
            created_at: row.removed_at,
          };
        }),
      ...state.steps
        .filter((row) => row.retired_at)
        .map((row) => ({
          ...row,
          kind: "step",
          summary: "Retired step",
          created_at: row.retired_at,
        })),
    ];
    return entries
      .filter(
        (row) =>
          (ctx.partsView
            ? inHistoryScope(ctx, row)
            : !memo.scope ||
              row.item_id === memo.scope ||
              state.occurrences.find((parent) => parent.id === row.parent_id)
                ?.item_id === memo.scope) &&
          (!memo.q ||
            (row.title + " " + row.summary + " " + (row.archive_reason || ""))
              .toLowerCase()
              .includes(memo.q.toLowerCase())) &&
          (memo.archiveType === "all" ||
            row.kind ===
              (memo.archiveType === "instructions" ? "step" : "item")),
      )
      .sort(
        (a, b) =>
          b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id),
      );
  }
  async function load(append = false) {
    const generation = ++requestNumber;
    saveScroll();
    retry.hidden = true;
    more.disabled = true;
    status.textContent = "";
    const finishActivity = beginActivity(root, "Loading history…");
    try {
      let entries = [],
        nextCursor = null,
        total = 0;
      if (memo.mode === "archive") {
        const all = archivedEntries(),
          target = append
            ? memo.entries.length + 20
            : Math.max(20, memo.entries.length);
        entries = all.slice(0, target);
        total = all.length;
        nextCursor = entries.length < total ? String(entries.length) : null;
      } else {
        const target = append ? 20 : Math.max(20, memo.entries.length);
        let cursor = append ? memo.cursor : null;
        do {
          const params = new URLSearchParams({
              type: memo.type,
              ...historyScope(ctx, memo.scope),
              q: memo.q,
              limit: "20",
              ...(cursor ? { cursor } : {}),
            }),
            page = await ctx.client.request(
              "/" + ctx.projectId + "/history?" + params,
            );
          if (generation !== requestNumber || !root.isConnected) return;
          entries.push(
            ...page.entries.filter((entry) => inHistoryScope(ctx, entry)),
          );
          total = page.total;
          cursor = page.nextCursor;
        } while (cursor && entries.length < target);
        nextCursor = cursor;
        if (append) entries = [...memo.entries, ...entries];
      }
      if (generation !== requestNumber || !root.isConnected) return;
      memo.entries = entries;
      memo.cursor = nextCursor;
      list.replaceChildren();
      for (const entry of entries)
        list.append(entryCard(entry, () => select(entry)));
      markSelection();
      if (nextCursor) list.append(more);
      list.scrollTop = memo.scroll || 0;
      status.textContent = entries.length
        ? entries.length + " of " + total + " entries"
        : memo.q || memo.scope || memo.type !== "all"
          ? "No entries match these filters."
          : memo.mode === "archive"
            ? "Archived parts and retired instructions will appear here."
            : "Add a record or save a revision to start this History.";
      if (!entries.length) list.append(node("p", status.textContent));
      if (
        memo.selected &&
        memo.detailOpen &&
        (!append || !detail.childElementCount)
      ) {
        const selected = entries.find((entry) => entry.id === memo.selected);
        if (selected || (!ctx.partsView && memo.mode !== "archive"))
          await select(selected || memo.selected, {
            focus: false,
            capture: false,
          });
        else {
          if (ctx.partsView) memo.selected = null;
          memo.detailOpen = false;
          delete panes.dataset.detailOpen;
          detail.replaceChildren();
        }
      } else if (!memo.detailOpen) restoreScroll();
    } catch (error) {
      if (generation !== requestNumber || !root.isConnected) return;
      status.textContent = error.message;
      retryMore = append;
      retry.hidden = false;
    } finally {
      finishActivity();
      if (generation === requestNumber) more.disabled = false;
    }
  }
  const reset = () => {
    ++selectionNumber;
    memo.cursor = null;
    memo.scroll = 0;
    memo.pageScroll = 0;
    memo.selected = null;
    memo.detailOpen = false;
    memo.entries = [];
    delete panes.dataset.detailOpen;
    detail.replaceChildren();
    list.replaceChildren();
    void load();
  };
  function renderToolbar() {
    toolbar.replaceChildren(
      field(
        "View",
        memo.mode,
        (value) => {
          memo.mode = value;
          renderToolbar();
          reset();
        },
        {
          options: [
            { value: "history", label: "History" },
            { value: "archive", label: "Archive" },
          ],
        },
      ),
      ...(part
        ? [node("strong", partLabel(part, part.name))]
        : [
            field(
              "Scope",
              memo.scope,
              (value) => {
                memo.scope = value;
                reset();
              },
              {
                options: [
                  { value: "", label: "Whole project" },
                  ...ctx.client.state.items.map((item) => ({
                    value: item.id,
                    label: partLabel(item, item.name),
                  })),
                ],
              },
            ),
          ]),
      field(
        "Type",
        memo.mode === "archive" ? memo.archiveType : memo.type,
        (value) => {
          if (memo.mode === "archive") memo.archiveType = value;
          else memo.type = value;
          reset();
        },
        {
          options:
            memo.mode === "archive"
              ? [
                  { value: "all", label: "All archived items" },
                  { value: "parts", label: "Parts and subassemblies" },
                  { value: "instructions", label: "Instructions and groups" },
                ]
              : [
                  { value: "all", label: "All" },
                  { value: "tests", label: "Tests / Measurements" },
                  { value: "problems", label: "Failures" },
                  { value: "changes", label: "Change notes and file changes" },
                  { value: "notes", label: "Notes and photos" },
                  { value: "conversations", label: "Conversations" },
                  {
                    value: "part_changes",
                    label: "Inquiries and change requests",
                  },
                  {
                    value: "releases",
                    label: "Released revisions and reviews",
                  },
                  { value: "revisions", label: "Part revisions" },
                  {
                    value: "instruction_revisions",
                    label: "Instruction history",
                  },
                ],
        },
      ),
      field(
        "Search history",
        memo.q,
        (value) => {
          memo.q = value;
          reset();
        },
        { type: "search" },
      ),
      button(
        "Clear Filters",
        () => {
          memo.scope = ctx.partsView ? ctx.itemId : "";
          memo.type = "all";
          memo.archiveType = "all";
          memo.q = "";
          renderToolbar();
          reset();
        },
        { variant: "quiet" },
      ),
    );
  }
  renderToolbar();
  queueMicrotask(() => {
    initSplitPanes(panes, {
      key: "project-history",
      panes: [
        { key: "history", selector: ".project-history-list", name: "History" },
      ],
    });
    void load();
  });
  return root;
}
export async function latestHistory(ctx, container) {
  const result = await ctx.client.request(
    "/" +
      ctx.projectId +
      "/history?" +
      new URLSearchParams({
        ...historyScope(ctx, ctx.itemId),
        type: "activity",
        limit: "5",
      }),
  );
  for (const entry of result.entries)
    if (inHistoryScope(ctx, entry))
      container.append(
        entryCard(entry, () => ctx.openHistory(ctx.itemId, entry.id)),
      );
  return result.total;
}
