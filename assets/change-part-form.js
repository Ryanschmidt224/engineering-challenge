import { changeHref, personName } from "./change-client.js";
import { revisionLetter } from "./project-presentation.js";
import { node } from "./workshop-ui.js";
import {
  action,
  control,
  editor,
  operations,
  people,
  photos,
  toggle,
} from "./change-part-controls.js";

function routing(scope, record, opId) {
  const assignments = new Map(),
    optional = new Set(record?.recipients || []);
  const choices = people(scope);
  const recipients = node("div", "", "change-recipients");
  const group = node("fieldset", "", "ui-editor-group");
  const count = node("span", "", "muted");
  group.append(node("legend", "Send to"), count, recipients);
  const notify = choices.map(({ label, value }) => {
    const row = toggle(label, optional.has(value), (yes) => {
      if (yes) optional.add(value);
      else optional.delete(value);
      sync();
    });
    recipients.append(row);
    return { value, input: row.firstChild };
  });
  const tasks = node("div");
  function sync() {
    const required = new Set([
      scope.ownerId,
      ...Array.from(assignments.values(), (a) => a.personId).filter(Boolean),
    ]);
    for (const { input, value } of notify) {
      input.checked = required.has(value) || optional.has(value);
      input.disabled = required.has(value);
    }
    count.textContent =
      "The owner and action assignees are included automatically. " +
      notify.filter((n) => n.input.checked).length +
      " selected.";
  }
  function add(selected) {
    const task = node("fieldset", "", "ui-editor-group");
    const operation = scope.operations.find((row) => row.id === selected);
    const assignee =
      choices.find(
        (row) => row.value === (operation?.ownerId || operation?.assigneeId),
      )?.value || "";
    const data = {
      opId: operation?.id || "",
      personId: assignee,
      due: "release",
      text: "",
    };
    assignments.set(task, data);
    const person = control(
      "Assigned to",
      assignee,
      {
        required: true,
        options: [{ value: "", label: "Choose a person" }, ...choices],
      },
      (id) => {
        data.personId = id;
        sync();
      },
    );
    task.append(node("legend", "Required action"));
    if (scope.operations.length)
      task.append(
        control(
          "Operation",
          data.opId,
          { options: operations(scope) },
          (id) => {
            data.opId = id;
            const operation = scope.operations.find((row) => row.id === id);
            const owner = operation?.ownerId || operation?.assigneeId;
            if (choices.some((row) => row.value === owner)) {
              data.personId = owner;
              person.lastChild.value = owner;
              sync();
            }
          },
        ),
      );
    const description = control(
      "Action needed",
      "",
      { required: true, type: "textarea" },
      (text) => (data.text = text),
    );
    task.append(
      description,
      person,
      control(
        "Due",
        "release",
        {
          options: [
            { value: "release", label: "Before release" },
            { value: "manufacture", label: "Before manufacture" },
          ],
        },
        (due) => (data.due = due),
      ),
      action(
        "Remove action",
        () => {
          assignments.delete(task);
          task.remove();
          sync();
        },
        "quiet",
      ),
    );
    tasks.append(task);
    sync();
    description.lastChild.focus();
  }
  const addButton = action("Add action", () => add());
  if (scope.operations.some((row) => row.id === opId)) add(opId);
  sync();
  return {
    tasks,
    group,
    addButton,
    collect() {
      return {
        actions: Array.from(assignments.values(), (a) => ({
          ...a,
          opId: a.opId || undefined,
        })),
        recipients: notify
          .filter((n) => n.input.checked && !n.input.disabled)
          .map((n) => n.value),
      };
    },
  };
}

export function requestForm(
  { ctx, scope, participantId, onSave, back, origin, opId },
  kind,
  record,
) {
  const converting = kind === "convert",
    resubmitting = kind === "resubmit";
  let command = kind;
  const topic = converting
    ? "Convert inquiry"
    : resubmitting
      ? "Resubmit request"
      : "Request change";
  const submit = converting
    ? "Initiate change"
    : resubmitting
      ? "Resubmit request"
      : "Send request";
  const what = control(
    converting ? "What changed" : "Requested change",
    record?.what,
    { type: "textarea", required: true },
  );
  const why = control("Why", record?.why, { type: "textarea", required: true });
  const note = control("Reply to owner (optional)", "", { type: "textarea" });
  const images = control("Marked images (optional)", "", { type: "file" });
  const upload = images.lastChild;
  upload.accept =
    "image/jpeg,image/png,image/webp,image/gif,image/avif,image/heic,image/heif";
  upload.multiple = true;
  const route = resubmitting ? null : routing(scope, record, opId);
  const { form, fields, button } = editor(
    topic,
    submit,
    () => {
      const fileIds = Array.from(upload.files);
      if (
        fileIds.length +
          new Set([
            ...(record?.fileIds || []),
            ...(record?.questions || []).flatMap((q) => q.fileIds || []),
          ]).size >
        20
      )
        throw Error("Keep up to 20 images on a change.");
      if (
        fileIds.some(
          (file) =>
            file.size > 20 * 1024 * 1024 ||
            !file.size ||
            !file.type.startsWith("image/"),
        )
      )
        throw Error("Choose image files up to 20 MB each.");
      return onSave({
        action: command,
        what: what.lastChild.value.trim(),
        why: why.lastChild.value.trim(),
        fileIds,
        ...(resubmitting
          ? { note: note.lastChild.value.trim() }
          : route.collect()),
        ...(origin && !record ? { linkedFrom: origin } : {}),
      });
    },
    back,
  );
  const revision = scope.release
    ? "Released " + revisionLetter(scope.release.level)
    : "Draft " + revisionLetter(scope.level);
  fields.append(
    node("p", [scope.part_number, scope.name, revision].join(" · ")),
    node(
      "p",
      (converting ? "Converted by " : "Requested by ") +
        personName(scope, participantId) +
        " · For review by " +
        personName(scope, scope.ownerId),
      "muted",
    ),
  );
  if (origin && !record) {
    const link = node("a", "Open related request");
    link.href = changeHref(origin.partId, { change: origin.changeId });
    link.target = "_blank";
    link.rel = "noopener";
    fields.append(link);
  }
  // Change the wording in place so the description, files and assignments
  // survive a switch. Both paths still go to the owner for review.
  if (kind === "request" || kind === "initiate") {
    const update = (checked) => {
      command = checked ? "initiate" : "request";
      what.firstChild.textContent = checked
        ? "What changed"
        : "Requested change";
      button.textContent = checked ? "Send change" : "Send request";
    };
    const made = toggle("Change already made", kind === "initiate", update);
    update(made.firstChild.checked);
    fields.append(made);
  }
  if (converting)
    fields.append(
      node("p", "Replies, estimates and images stay with this request."),
    );
  if (resubmitting && record.reason) fields.append(node("p", record.reason));
  fields.append(what, why);
  if (resubmitting) fields.append(note);
  if (record?.fileIds?.length) fields.append(photos(ctx, record.fileIds));
  fields.append(images);
  if (route) fields.append(route.tasks, route.addButton, route.group);
  return form;
}
