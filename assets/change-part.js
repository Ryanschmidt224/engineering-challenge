import { featureVisibility } from "./feature-visibility.js";
import { conversationEditor } from "./part-conversations.js";
import {
  changeHref,
  loadChanges,
  personName,
  saveChange,
} from "./change-client.js";
import { inquiryForm, inquiryView } from "./change-inquiry.js";
import {
  action,
  bar,
  control,
  editor,
  people,
} from "./change-part-controls.js";
import { requestForm } from "./change-part-form.js";
import { threadSummary } from "./change-queue.js";
import { changeDetails } from "./change-part-view.js";
import { hasManufacturingDraft } from "./manufacturing/session.js";
import { releaseSource } from "./part-release-status.js";
import { releaseDialog } from "./part-releases.js";
import { information } from "./project-information.js";
import { node } from "./workshop-ui.js";

function summarize({ ctx, item, scope }, record) {
  const participants = Array.from(
    new Set(
      record.history.map((entry) => entry.participantName).filter(Boolean),
    ),
  ).join(", ");
  const sourceUrl = new URL(
    changeHref(scope.partId, { change: record.id }),
    location.origin,
  ).href;
  conversationEditor(ctx, item, {
    changeId: record.id,
    sourceUrl,
    ...(participants.length <= 500 && { participants }),
  });
}
function topicNotes(record) {
  const notes = node("div");
  notes.dataset.topicNotes = record.id;
  return notes;
}

function overview(model, open, picker) {
  const { scope } = model;
  const area = node("div", "", "change-body");
  const menu = bar();
  menu.hidden = true;
  const trigger = action("New entry", () => toggleMenu(menu.hidden), "primary");
  trigger.setAttribute("aria-expanded", "false");
  menu.id = "part-entry-" + crypto.randomUUID();
  trigger.setAttribute("aria-controls", menu.id);
  function toggleMenu(show) {
    menu.hidden = !show;
    trigger.setAttribute("aria-expanded", String(show));
  }
  area.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !menu.hidden) {
      toggleMenu(false);
      trigger.focus();
    }
  });
  if (model.participantId && scope.ownerId) {
    menu.append(
      action("Change inquiry", () => open(null, "inquiry")),
      action("Request change", () => open(null, "request")),
    );
  } else {
    menu.append(
      node(
        "p",
        "Assign a part owner and link a team member before starting a change.",
        "muted",
      ),
    );
  }
  if (model.engineering)
    menu.append(
      action("Log conversation", () => {
        toggleMenu(false);
        conversationEditor(model.ctx, model.item);
      }),
    );
  const head = bar(trigger);
  if (picker) head.append(picker);
  area.append(head, menu);
  const pending = scope.records.filter(
    (r) => !["closed", "released", "declined"].includes(r.state),
  );
  if (pending.length) area.append(node("h3", "Open changes"));
  for (const record of pending) {
    const entry = node("div", "", "change-entry");
    const copy = node("div");
    const summary = threadSummary(scope, record);
    copy.append(
      node("strong", record.what),
      node(
        "p",
        (record.kind === "inquiry" ? "Inquiry · " : "") + summary.label,
        "muted",
      ),
      topicNotes(record),
    );
    const button = action("Open", () => open(record));
    button.setAttribute("aria-label", "Open " + record.what);
    entry.append(copy, button);
    area.append(entry);
  }
  return area;
}

function inquiry(model, record) {
  const { scope, participantId, imported, onSave } = model;
  const area = node("div", "", "change-body");
  if (imported) area.append(node("p", "Imported history · Read only", "muted"));
  area.append(
    inquiryView(scope, record, {
      participantId,
      full: true,
      onSave: imported ? null : onSave,
    }),
  );
  if (!imported && model.engineering) {
    const mine = participantId === record.requesterId;
    const owner = participantId === scope.ownerId;
    const activeRequester = scope.people.some(
      (person) => person.id === record.requesterId && !person.archived,
    );
    area.append(
      bar(
        (mine || owner) &&
          action("Convert to change", () => model.edit("convert")),
        (mine || (owner && !activeRequester)) &&
          record.state === "open" &&
          action("Close inquiry", () =>
            model.command(
              "Close inquiry",
              "Close inquiry",
              [["Inquiry", record.what]],
              { action: "close" },
              "Note (optional)",
              false,
            ),
          ),
      ),
    );
  }
  return area;
}

function setLink(params) {
  const url = new URL(location.href);
  for (const key of [
    "change",
    "newChange",
    "person",
    "opId",
    "fromPartId",
    "fromChangeId",
    "imported",
  ]) {
    if (params[key]) url.searchParams.set(key, params[key]);
    else url.searchParams.delete(key);
  }
  history.replaceState(history.state, "", url);
}

// Restored threads are evidence only. Resolve names from the preserved
// record, never from people or operations in the destination account.
function archivedScope(scope, record) {
  const names = new Map(),
    owners = record.history.filter((entry) => entry.ownerId);
  const remember = (id, name) => {
    if (id && name) names.set(id, name);
  };
  for (const item of [
    ...record.actions,
    ...record.questions,
    ...record.concerns,
    ...record.flags,
    ...record.history,
  ]) {
    remember(item.personId, item.personName);
    remember(item.participantId, item.participantName);
    remember(item.reviewerId, item.reviewerName);
    remember(item.ownerId, item.ownerName);
  }
  return {
    ...scope,
    ownerId: owners.at(-1)?.ownerId,
    operations: [],
    people: Array.from(names, ([id, name]) => ({ id, name })),
  };
}
function mount(ctx, item, source, section, scope, params) {
  const choices = people(scope);
  const engineering = ctx.client.state.editing?.engineering !== false;
  let participantId =
    scope.fixedPersonId ||
    choices.find((row) => row.value === params.get("person"))?.value ||
    scope.personId;
  const selectedId = params.get("change"),
    imported = params.get("imported") === "1";
  const selected = (imported ? scope.imported : scope.records)?.find(
    (row) => row.id === selectedId,
  );
  const kind = ["request", "initiate", "inquiry"].find(
    (key) =>
      key === params.get("newChange") && (key !== "initiate" || engineering),
  );
  const opId = scope.operations.find(
    (row) => row.id === params.get("opId"),
  )?.id;
  const origin =
    ["request", "initiate"].includes(kind) &&
    params.get("fromPartId") &&
    params.get("fromChangeId")
      ? {
          partId: params.get("fromPartId"),
          changeId: params.get("fromChangeId"),
        }
      : null;
  const body = section.body;
  const back = () => open(null);
  function open(record, start, readOnly = false, initial = false) {
    const focused = record || start;
    const operation = initial || (record && record === selected) ? opId : null;
    const links = {
      change: record?.id,
      newChange: start,
      person: focused ? participantId : null,
      opId: focused ? operation : null,
      imported: readOnly ? "1" : null,
    };
    if (!initial) setLink(links);
    const model = {
      engineering,
      ctx,
      item,
      source,
      scope: readOnly ? archivedScope(scope, record) : scope,
      participantId,
      imported: readOnly,
      opId: operation,
      origin: initial ? origin : null,
      back: () => open(record, null, readOnly),
      edit: (name) => model.replace(requestForm(model, name, record), false),
      review: (trigger) => releaseDialog(ctx, item, source, trigger),
      replace: (form, showParticipant = true) => {
        const recording = node(
          "p",
          "Recording for " + personName(scope, participantId),
          "muted",
        );
        body.replaceChildren(...(showParticipant ? [recording] : []), form);
        section.root.scrollIntoView({ block: "start" });
      },
      command: (title, submit, rows, payload, caption, required = true) => {
        const note = control(caption, "", { type: "textarea", required });
        const { form, fields } = editor(
          title,
          submit,
          () => model.onSave({ ...payload, note: note.lastChild.value.trim() }),
          model.back,
        );
        fields.append(information("Review", rows), note);
        model.replace(form);
      },
      onSave: async (payload) => {
        if (readOnly || !body.isConnected) throw Error("Reopen this change.");
        if (
          hasManufacturingDraft(ctx.client) ||
          ctx.client.hasPendingChanges ||
          body
            .closest(".project-part-page")
            ?.querySelector("[data-unsaved-page-edit]")
        )
          throw Error(
            "Finish the other edits to this part before saving the change.",
          );
        body.setAttribute("aria-busy", "true");
        body.inert = true;
        try {
          const result = await saveChange(scope, {
            ...payload,
            participantId,
            ...(record && { changeId: record.id }),
          });
          if (!body.isConnected) return;
          setLink({
            change: result.changeId,
            person: participantId,
            opId: operation,
          });
          if ((await ctx.refresh()) === false)
            ctx.notify("Saved. Reload this part to see the change.");
        } finally {
          body.removeAttribute("aria-busy");
          body.inert = false;
        }
      },
    };
    if (start) {
      if (start === "inquiry")
        model.replace(inquiryForm(scope, model.onSave, back));
      else model.edit(start);
      return;
    }
    const content = node("div", "", "change-body");
    if (record)
      content.append(
        bar(
          action("Back to changes", back),
          !readOnly &&
            engineering &&
            action("Summarize in change log", () => summarize(model, record)),
        ),
      );
    const picker =
      !readOnly && !scope.fixedPersonId && choices.length > 1
        ? control(
            "Recording for",
            participantId,
            { options: choices },
            (id) => {
              participantId = id;
              open(record);
            },
          )
        : null;
    if (picker && record) {
      content.append(picker);
      if (participantId !== scope.personId)
        content.append(
          node(
            "p",
            "The administrator and participant are both recorded.",
            "muted",
          ),
        );
    }
    if (initial && selectedId && !selected)
      content.append(
        node(
          "p",
          "This change is unavailable. Choose another record.",
          "error",
        ),
      );
    content.append(
      record
        ? record.kind === "inquiry"
          ? inquiry(model, record)
          : changeDetails(model, record)
        : overview(model, open, picker),
    );
    if (record) content.append(topicNotes(record));
    body.replaceChildren(content);
    section.refreshNotes();
    if (!initial || selectedId) section.root.scrollIntoView({ block: "start" });
  }
  open(selected, selected ? null : kind, !!selected && imported, true);
}

export function appendPartChanges(ctx, item, panel) {
  const source = releaseSource(ctx, item);
  if (
    !source ||
    source.archived ||
    ctx.client.state.libraryLinks?.some((row) => row.item_id === item.id)
  )
    return;
  if (!featureVisibility().team) {
    // Keep the historical discussion summaries and the personal log. Do not
    // expose person selection or start another approval workflow.
    panel.loadChangeScope = () => loadChanges(ctx, item);
    panel.body.append(
      bar(action("Log conversation", () => conversationEditor(ctx, item))),
    );
    return;
  }
  const { changes = 0, inquiries = 0 } = source.changeCounts || {};
  if (changes || inquiries)
    panel.aside.append(
      node(
        "span",
        [
          changes &&
            changes + " open " + (changes === 1 ? "change" : "changes"),
          inquiries &&
            inquiries + " open " + (inquiries === 1 ? "inquiry" : "inquiries"),
        ]
          .filter(Boolean)
          .join(" · "),
        "change-history-count",
      ),
    );
  const root = node("section", "", "part-changes");
  root.dataset.section = "part-changes";
  root.setAttribute("aria-label", "Part changes");
  const section = {
    root,
    body: root,
    refreshNotes: () => panel.refreshNotes?.(),
  };
  panel.body.append(root);
  let pending;
  panel.loadChangeScope = () =>
    (pending ??= loadChanges(ctx, item).catch((error) => {
      pending = null;
      throw error;
    }));
  const params = new URLSearchParams(location.search);
  let started = false;
  async function load() {
    if (!panel.root.open || started) return;
    started = true;
    section.body.replaceChildren(node("p", "Loading changes…", "muted"));
    try {
      const scope = await panel.loadChangeScope();
      mount(ctx, item, source, section, scope, params);
    } catch (error) {
      started = false;
      section.body.replaceChildren(
        node("p", error.message, "error"),
        action("Try again", load),
      );
    }
  }
  panel.root.addEventListener("toggle", load);
  if (params.has("change") || params.has("newChange")) panel.root.open = true;
}
