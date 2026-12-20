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
import { label, changeDetails } from "./change-part-view.js";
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
    sourceUrl,
    ...(participants.length <= 500 && { participants }),
  });
}
function overview(model, open) {
  const { scope } = model;
  const area = node("div", "", "change-body");
  if (model.participantId && scope.ownerId) {
    const start = (kind, title) => action(title, () => open(null, kind));
    area.append(
      bar(
        start("inquiry", "Change inquiry"),
        start("request", "Request change"),
        start("initiate", "Change initiated"),
      ),
    );
  } else
    area.append(
      node(
        "p",
        "Assign a part owner and link a team member before starting a change.",
        "muted",
      ),
    );
  const previous = window.BSUI.section({
    title: "Past changes and inquiries",
    role: "past-changes",
  });
  function row(record, imported = false) {
    const past =
      imported || ["closed", "released", "declined"].includes(record.state);
    const entry = node("div", "", "change-entry"),
      copy = node("div");
    if (record.state === "declined") entry.classList.add("change-declined");
    copy.append(
      node("strong", (imported ? "Imported · " : "") + label(record)),
      node("p", record.what),
    );
    if (record.state === "declined") copy.append(node("p", record.reason));
    const button = action("Open", () => open(record, null, imported));
    button.setAttribute("aria-label", "Open " + record.what);
    entry.append(copy, button);
    (past ? previous.body : area).append(entry);
  }
  for (const record of scope.records) row(record);
  for (const record of scope.imported || []) row(record, true);
  if (previous.body.childElementCount) {
    previous.setCount(previous.body.childElementCount);
    area.append(previous.root);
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
  if (!imported) {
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
  let participantId =
    choices.find((row) => row.value === params.get("person"))?.value ||
    scope.personId;
  const selectedId = params.get("change"),
    imported = params.get("imported") === "1";
  const selected = (imported ? scope.imported : scope.records)?.find(
    (row) => row.id === selectedId,
  );
  const kind = ["request", "initiate", "inquiry"].find(
    (key) => key === params.get("newChange"),
  );
  const opId = scope.operations.find(
    (row) => row.id === params.get("opId"),
  )?.id;
  const origin =
    kind === "request" && params.get("fromPartId") && params.get("fromChangeId")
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
            action("Summarize in change log", () => summarize(model, record)),
        ),
      );
    if (!readOnly && choices.length > 1) {
      content.append(
        control("Recording for", participantId, { options: choices }, (id) => {
          participantId = id;
          open(record);
        }),
      );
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
        : overview(model, open),
    );
    body.replaceChildren(content);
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
  const section = window.BSUI.section({
    title: "Part changes",
    role: "part-changes",
    open: true,
  });
  section.root.classList.add("part-changes");
  panel.body.append(section.root);
  const params = new URLSearchParams(location.search);
  let started = false;
  async function load() {
    if (!panel.root.open || started) return;
    started = true;
    section.body.replaceChildren(node("p", "Loading changes…", "muted"));
    try {
      const scope = await loadChanges(ctx, item);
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
