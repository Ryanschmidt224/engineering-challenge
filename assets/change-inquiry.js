import { beginActivity } from "./activity-feedback.js";
import { changeHref, personName } from "./change-client.js";
import { fileDropTarget } from "./file-selection.js";
import { readControl } from "./part-page-mode.js";
import { projectPhotoUrl } from "./project-photo-urls.js";
import { revisionLetter } from "./project-presentation.js";
import { actions, checkbox, field, node, readValue } from "./workshop-ui.js";

const labels = {
  none: "No impact expected",
  changes: "Changes expected",
  info: "Need more information",
  response: "Information supplied",
  ask: "Follow-up question",
};
const button = (name, click, variant = "") =>
  readControl(window.BSUI.button(name, click, { variant }));
const stamp = (at) => new Date(at).toLocaleString();
const inputOf = (row) => row.querySelector("textarea,input,select");
function input(label, value = "", type = "text", options = null, max = 4000) {
  const row = field(label, value, () => {}, { type, options });
  const control = readControl(inputOf(row));
  if (type === "textarea") control.rows = 2;
  if (!options && ["textarea", "text"].includes(type)) control.maxLength = max;
  if (type === "number") {
    control.min = "0";
    control.max = "1000000";
  }
  return row;
}
function photos(label) {
  const row = input(label, "", "file");
  const file = inputOf(row);
  file.accept =
    "image/png,image/jpeg,image/webp,image/gif,image/avif,image/heic,image/heif";
  file.multiple = true;
  return row;
}
const value = (row) => inputOf(row).value.trim();
function reveal(title, ...nodes) {
  const details = node("details");
  details.append(node("summary", title), ...nodes);
  return details;
}

// Keep an editor's native inputs (including selected images) alive on a
// failed upload or stale revision. Only the host refreshes a successful save.
function editor(onSave) {
  const form = node("form", "", "inquiry-form"),
    error = node("p");
  error.setAttribute("role", "alert");
  async function submit(collect) {
    if (form.hasAttribute("aria-busy")) return;
    const controls = [...form.elements].filter((control) => !control.disabled);
    form.setAttribute("aria-busy", "true");
    error.textContent = "";
    const finish = beginActivity(form, "Saving…");
    try {
      const data = collect();
      for (const control of controls) control.disabled = true;
      await onSave(data);
    } catch (problem) {
      error.textContent = problem.message;
      error.scrollIntoView({ block: "nearest" });
    } finally {
      finish();
      for (const control of controls) control.disabled = false;
      form.removeAttribute("aria-busy");
    }
  }
  form.onsubmit = (event) => event.preventDefault();
  return { form, error, submit };
}

// Attachments belong to the inquiry. Keep them local until Send, even
// when the recipient selection changes or a save needs to be retried.
function inquiryImages() {
  const row = photos("Images (optional)");
  const picker = inputOf(row);
  const list = node("div");
  const files = new Set();
  const warning = node("span");
  warning.setAttribute("role", "alert");
  function add(batch) {
    if (picker.disabled) return;
    warning.textContent = "";
    if (files.size + batch.length > 20) {
      warning.textContent = "Choose up to 20 images.";
      return;
    }
    if (
      batch.some(
        (file) =>
          !file.size ||
          file.size > 20 * 1024 * 1024 ||
          !picker.accept.split(",").includes(file.type),
      )
    ) {
      warning.textContent = "Choose image files up to 20 MB each.";
      return;
    }
    for (const file of batch) {
      if (files.has(file)) continue;
      files.add(file);
      const preview = node("img");
      preview.alt = "";
      const url = URL.createObjectURL(file);
      preview.onload = preview.onerror = () => {
        URL.revokeObjectURL(url);
        if (!preview.naturalWidth) preview.remove();
      };
      preview.src = url;
      const remove = button(
        "Remove",
        () => {
          files.delete(file);
          pending.remove();
          warning.textContent = "";
        },
        "quiet",
      );
      remove.setAttribute("aria-label", "Remove " + file.name);
      const pending = node("div", "", "inquiry-pending-image");
      pending.append(preview, node("span", file.name), remove);
      list.append(pending);
    }
  }
  const drop = readControl(
    fileDropTarget(add, {
      label: "Drop or paste inquiry images",
      text: "Drop images or paste a screenshot",
      onEmpty: () => {
        warning.textContent = "Choose an image or paste a screenshot.";
      },
    }),
  );
  picker.hidden = true;
  picker.onchange = () => {
    add(Array.from(picker.files));
    picker.value = "";
  };
  const controls = node("div");
  controls.append(
    picker,
    button("Add image", () => picker.click()),
    drop,
    warning,
    list,
  );
  row.append(controls);
  return { row, files };
}

export function inquiryForm(scope, onSave, onCancel) {
  const { form, error, submit } = editor(onSave);
  const what = input("Proposed change", "", "textarea");
  const why = input("Reason (optional)", "", "textarea");
  const question = input("Question (optional)", "", "textarea");
  inputOf(what).required = true;
  inputOf(question).placeholder =
    "Leave blank to send the proposed change on its own.";
  const fromTask = new URLSearchParams(location.search).get("opId");
  const operation = input(
    "Operation",
    scope.operations.find((op) => op.id === fromTask)?.id || "",
    "text",
    [
      { value: "", label: "General" },
      ...scope.operations.map((op, i) => ({
        value: op.id,
        label: i + 1 + ". " + op.title,
      })),
    ],
  );
  const dimensions = input(
    "Dimensions or detail (optional)",
    "",
    "textarea",
    null,
    1000,
  );
  const images = inquiryImages();
  const recipients = node("fieldset", "", "ui-editor-group");
  const members = [];
  const selectAll = checkbox("Select all", false, (checked) => {
    for (const member of members) member.box.checked = checked;
  });
  const all = readControl(selectAll.firstChild);
  recipients.append(node("legend", "Send to"), selectAll);
  const selected = () =>
    members.filter(({ box }) => box.checked).map(({ id }) => id);
  for (const person of scope.people.filter((row) => !row.archived)) {
    const selector = checkbox(person.name, false, () => {
      const count = selected().length;
      all.checked = !!count && count === members.length;
      all.indeterminate = count > 0 && !all.checked;
    });
    members.push({ id: person.id, box: readControl(selector.firstChild) });
    recipients.append(selector);
  }
  function payload() {
    const people = selected();
    if (!value(what)) throw Error("Describe the proposed change.");
    if (!people.length) throw Error("Choose at least one person.");
    if (people.length > 50) throw Error("Choose up to 50 people.");
    return {
      action: "inquiry",
      what: value(what),
      why: value(why),
      question: value(question) || value(what),
      opId: value(operation) || null,
      dimensions: value(dimensions),
      fileIds: [...images.files],
      recipients: people,
    };
  }
  const send = button("Send inquiry", () => form.requestSubmit(), "primary");
  form.onsubmit = (event) => {
    event.preventDefault();
    submit(payload);
  };
  const footer = actions(send);
  if (onCancel) footer.append(button("Cancel", onCancel));
  form.append(
    node("h3", "Change inquiry"),
    node(
      "p",
      "Everyone selected gets the same inquiry. Replies are optional and leave production unchanged.",
      "muted",
    ),
    what,
    question,
    why,
    ...(scope.operations.length ? [operation] : []),
    dimensions,
    images.row,
    recipients,
    error,
    footer,
  );
  return form;
}

function marked(scope, container, ids, small = false) {
  for (const [index, id] of (ids || []).entries()) {
    const img = node("img");
    img.alt = "Marked detail " + (index + 1);
    img.loading = "lazy";
    img.src = projectPhotoUrl(scope.projectId, id, small ? "thumb" : "preview");
    const zoom = readControl(node("button", "", "inquiry-mark"));
    zoom.type = "button";
    zoom.setAttribute("aria-label", "Enlarge marked detail " + (index + 1));
    zoom.append(img, node("span", "Enlarge"));
    zoom.onclick = () => window.BSPhotoViewer.open(img);
    container.append(zoom);
  }
}

function responseOptions(scope, record, personId) {
  const participants = new Set([
    record.requesterId,
    ...record.questions.map((q) => q.personId),
    scope.ownerId,
  ]);
  return Array.from(participants)
    .filter(
      (id) =>
        id !== personId &&
        scope.people.some((row) => !row.archived && row.id === id),
    )
    .map((id) => ({ value: id, label: personName(scope, id) }));
}
function estimateFields(previous) {
  const work = input("Work needed", previous?.work, "textarea", null, 2000);
  const labor = input("Estimated labor", previous?.duration ?? "", "number");
  const days = input("Added workdays", previous?.days ?? "", "number");
  const unit = readControl(node("select", "", "field"));
  unit.setAttribute("aria-label", "Labor unit");
  for (const name of ["minutes", "hours"]) {
    const option = node("option", name);
    option.value = name;
    unit.append(option);
  }
  unit.value = previous?.unit || "minutes";
  const group = node("div", "", "inquiry-labor");
  group.append(inputOf(labor), unit);
  labor.append(group);
  const detail = reveal("Work estimate (optional)", work, labor, days);
  detail.open =
    !!previous?.work || previous?.duration != null || previous?.days != null;
  detail.addEventListener(
    "invalid",
    () => {
      detail.open = true;
    },
    true,
  );
  const number = (row) => (value(row) === "" ? null : Number(value(row)));
  return {
    detail,
    estimate: () => ({
      work: value(work),
      duration: number(labor),
      days: number(days),
      unit: unit.value,
    }),
  };
}

// Answer choices only address the selected question. Opening the full record
// is never required to reply. Earlier answers are retained on the server.
function replyEditor(scope, record, question, personId, onSave) {
  const { form, error, submit } = editor(onSave);
  const original = personId === question.personId;
  const pending = question.state === "waiting" && question.nextId === personId;
  const targets = responseOptions(scope, record, personId);
  const canAsk =
    targets.length &&
    (original ||
      personId === record.requesterId ||
      personId === question.nextId);
  if (!original && !pending && !canAsk) return null;
  const previous = question.messages.findLast(
    (row) =>
      row.participantId === personId &&
      ["none", "changes", "info"].includes(row.answer),
  );
  const correcting = original && question.state === "answered";
  function body(answer, fields = {}) {
    return { action: "reply", questionId: question.id, answer, ...fields };
  }
  function start() {
    form.replaceChildren();
    form.onsubmit = (event) => event.preventDefault();
    error.textContent = "";
    if (pending) {
      show("response");
      return;
    }
    if (original && question.state === "open") choices();
    else if (correcting) {
      form.append(
        button("Edit reply", () => show(previous?.answer || "none", previous)),
      );
    } else if (original) {
      form.append(node("p", "Waiting for information.", "muted"));
      if (previous)
        form.append(
          button("Edit reply", () => show(previous.answer, previous), "quiet"),
        );
    }
    if (canAsk && (!original || question.state !== "open"))
      form.append(button("Ask a follow-up", () => show("ask"), "quiet"));
    form.append(error);
  }
  function choices() {
    const row = node("div", "", "inquiry-choices");
    row.append(
      button(labels.none, () => submit(() => body("none")), "primary"),
      button(labels.changes, () => show("changes")),
      button(labels.info, () => show("info")),
    );
    const note = button("Add a note first", () => show("none"), "quiet");
    form.append(
      row,
      actions(
        node("span", "“No impact expected” sends immediately.", "muted"),
        note,
      ),
    );
  }
  function show(answer, prior) {
    const asking = ["info", "ask"].includes(answer);
    const targeted =
      asking &&
      (answer === "ask" ||
        targets.length > 1 ||
        targets[0]?.value !== record.requesterId);
    const suggestion = input(
      "Proposed alternative",
      prior?.alternative,
      "textarea",
      null,
      2000,
    );
    const more = reveal("Proposed alternative (optional)", suggestion);
    more.open = !!prior?.alternative;
    const message = input(
      answer === "info"
        ? "What do you need to know?"
        : answer === "ask"
          ? "Follow-up question"
          : answer === "response"
            ? "Your answer"
            : answer === "changes"
              ? "What would need to change? (optional)"
              : "Note (optional)",
      prior?.note,
      "textarea",
    );
    const required = asking || answer === "response";
    inputOf(message).required = required;
    const back = () => start();
    const estimates = answer === "changes" ? estimateFields(prior) : null;
    let target;
    form.replaceChildren();
    if (original && answer !== "ask" && answer !== "response") {
      const row = node("div", "", "inquiry-choices");
      for (const key of ["none", "changes", "info"]) {
        const selected = key === answer;
        const control = button(
          labels[key],
          () => {
            if (!selected)
              show(key, {
                ...prior,
                ...estimates?.estimate(),
                ...(target && { toId: value(target) }),
                alternative: value(suggestion),
                note: value(message),
              });
          },
          selected ? "primary" : "",
        );
        control.setAttribute("aria-pressed", String(selected));
        row.append(control);
      }
      form.append(row);
    }
    if (targeted) {
      const defaultId =
        prior?.toId ||
        (answer === "info" ? record.requesterId : question.personId);
      const initial = targets.some((row) => row.value === defaultId)
        ? defaultId
        : targets[0]?.value;
      target = input("Send question to", initial, "text", targets);
      form.append(target);
    }
    form.append(message, more);
    if (estimates) form.append(estimates.detail);
    const send = button(
      asking ? "Send question" : correcting ? "Update reply" : "Send reply",
      () => form.requestSubmit(),
      "primary",
    );
    const footer = actions(send);
    if (pending && answer === "response") {
      if (canAsk)
        footer.append(button("Ask a follow-up", () => show("ask"), "quiet"));
    } else footer.append(button("Cancel", back));
    form.append(error, footer);
    form.onsubmit = (event) => {
      event.preventDefault();
      submit(() => {
        if (required && !value(message))
          throw Error(asking ? "Enter your question." : "Enter your answer.");
        if (target && !value(target))
          throw Error("Choose another person in the inquiry.");
        return body(answer, {
          note: value(message),
          alternative: value(suggestion),
          ...estimates?.estimate(),
          ...(target && { toId: value(target) }),
        });
      });
    };
    if (!pending || answer === "ask") inputOf(message).focus();
  }
  start();
  return form;
}

const statusNames = {
  open: "Open",
  waiting: "Waiting for information",
  answered: "Answered",
};

function operation(scope, question) {
  return (
    question.operation ||
    scope.operations.find((op) => op.id === question.opId)?.title ||
    (question.opId ? "Earlier operation" : "General")
  );
}

function identity(scope, record) {
  const revision = revisionLetter(record.level);
  if (!record.releaseId) return node("span", "Draft " + revision);
  const link = node("a", "Released " + revision);
  link.href = changeHref(scope.partId, { release: record.releaseId });
  return link;
}
function author(event, recipient = "") {
  const recorder =
    event.recordedByName && event.participantId !== event.recordedById
      ? " · Recorded by " + event.recordedByName
      : "";
  return event.participantName + recipient + " · " + stamp(event.at) + recorder;
}
function history(scope, question, events) {
  const card = node("article");
  const title = [
    question.personName || personName(scope, question.personId),
    operation(scope, question),
    statusNames[question.state],
  ];
  card.append(node("h3", title.join(" · ")));
  // Older inquiries can have a different prompt and image for each person.
  if (question.question)
    card.append(node("p", question.question, "inquiry-text"));
  if (question.dimensions)
    card.append(node("p", question.dimensions, "inquiry-text"));
  marked(scope, card, question.fileIds, true);
  for (const [index, message] of question.messages.entries()) {
    const entry = node("div", "", "inquiry-reply");
    const event =
      events.find(
        (row) => row.questionId === question.id && row.messageIndex === index,
      ) || message;
    const recipient = message.toId
      ? " → " + (message.toName || personName(scope, message.toId))
      : "";
    entry.append(
      node("strong", labels[message.answer]),
      node("p", author(event, recipient), "muted"),
    );
    if (message.note) entry.append(node("p", message.note, "inquiry-text"));
    const details = node("dl");
    for (const [label, value] of [
      ["Proposed alternative", message.alternative],
      ["Work needed", message.work],
      [
        "Estimated labor",
        message.duration != null ? message.duration + " " + message.unit : null,
      ],
      ["Added workdays", message.days],
    ])
      if (value !== null && value !== undefined && value !== "")
        details.append(readValue(label, value));
    if (details.childElementCount) entry.append(details);
    card.append(entry);
  }
  return card;
}

function fullRecord(scope, record, { participantId, onSave, full }) {
  const details = full
    ? node("section", "", "inquiry-record")
    : reveal("View full inquiry");
  if (!full) details.className = "inquiry-record";
  if (full)
    details.append(
      node("h3", record.kind === "inquiry" ? "Inquiry" : "Original inquiry"),
    );
  const answered = record.questions.filter(
    (row) => row.state === "answered",
  ).length;
  const info = node("div");
  const opening = record.history.find((entry) => entry.action === "inquiry");
  const closing = record.history.find((entry) => entry.action === "close");
  const active = record.kind === "inquiry" && record.state === "open";
  const requester = personName(scope, record.requesterId);
  const transferred =
    active && opening && opening.participantId !== record.requesterId;
  const sender =
    active && opening && !transferred
      ? { ...opening, participantName: requester }
      : opening;
  const facts = [
    ["Requested by", sender ? author(sender) : requester],
    ["Current requester", transferred && requester],
    ["Part owner", personName(scope, scope.ownerId)],
    ["Revision at inquiry", identity(scope, record)],
    ["Proposed change", opening?.what || record.what],
    ["Question", opening?.question !== opening?.what && opening?.question],
    ["Dimensions or detail", opening?.dimensions],
    ["Reason", opening?.why ?? record.why],
    ["Replies", answered + " of " + record.questions.length + " answered"],
    ["Closed by", closing && author(closing)],
    ["Closing note", closing?.note],
  ];
  for (const [label, item] of facts)
    if (item) info.append(window.BSUI.fieldRow(label, item).root);
  details.append(info);
  if (full || !opening?.question)
    marked(scope, details, opening?.fileIds ?? record.fileIds, true);
  for (const question of record.questions) {
    const entry = history(scope, question, record.history);
    if (active && question.nextId)
      entry.append(
        node(
          "p",
          "Next reply · " + personName(scope, question.nextId),
          "muted",
        ),
      );
    if (full && active && onSave) {
      const editor = replyEditor(
        scope,
        record,
        question,
        participantId,
        onSave,
      );
      if (editor) entry.append(editor);
    }
    details.append(entry);
  }
  const result =
    record.kind === "change"
      ? "Converted to a change request."
      : active
        ? "Replies are optional and do not approve a revision."
        : "Inquiry closed without initiating a revision.";
  details.append(node("p", result, "muted"));
  if (!full) {
    const link = node("a", "Open on part");
    link.href = changeHref(scope.partId, {
      change: record.id,
      person: participantId,
    });
    details.append(link);
  }
  return details;
}

// The question page uses only the selected question and its relevant prompt.
// Other recipients, estimates and the complete history remain collapsed.
export function inquiryView(
  scope,
  record,
  { participantId, questionId, onSave, full = false },
) {
  if (full) return fullRecord(scope, record, { participantId, onSave, full });
  const question = record.questions.find((q) => q.id === questionId);
  if (!question) return node("p", "Choose a question in My Work.");
  const root = node("section", "", "inquiry-focus");
  const heading = node("div", "", "inquiry-heading");
  const part = node("a", scope.part_number);
  part.href = changeHref(scope.partId);
  heading.append(
    part,
    node("strong", scope.name),
    identity(scope, record),
    node("span", operation(scope, question)),
  );
  const body = node("div", "", "inquiry-body");
  const last = question.messages.at(-1);
  const direct =
    question.nextId === participantId && ["ask", "info"].includes(last?.answer);
  const opening = record.history[0];
  const prompt = opening.question ? opening : question;
  body.append(node("h2", direct ? last.note : prompt.question, "inquiry-text"));
  if (opening.question && opening.what !== opening.question)
    body.append(node("p", opening.what, "inquiry-text"));
  if (direct) {
    body.append(node("p", prompt.question, "muted inquiry-text"));
    if (last.alternative)
      body.append(readValue("Proposed alternative", last.alternative));
  }
  if (prompt.dimensions)
    body.append(node("p", prompt.dimensions, "inquiry-text"));
  marked(scope, body, prompt.fileIds);
  if (last?.answer === "response" && participantId === question.personId) {
    const clarification = node("div", "", "inquiry-reply");
    clarification.append(
      node("strong", "Information supplied"),
      node("p", last.note, "inquiry-text"),
    );
    if (last.alternative)
      clarification.append(readValue("Proposed alternative", last.alternative));
    body.append(clarification);
  }
  const active = record.kind === "inquiry" && record.state === "open";
  if (question.state === "answered" || !active) {
    const status = node(
      "p",
      active ? "Reply sent · " + labels[last?.answer] : "Inquiry closed",
      "inquiry-reply",
    );
    status.setAttribute("role", "status");
    body.append(status);
  }
  if (active && onSave) {
    const reply = replyEditor(scope, record, question, participantId, onSave);
    if (reply) body.append(reply);
  }
  root.append(
    heading,
    body,
    fullRecord(scope, record, { participantId, full: false }),
  );
  return root;
}
