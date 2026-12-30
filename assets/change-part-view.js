import { changeHref, personName } from "./change-client.js";
import { releaseHref } from "./part-release-status.js";
import { inquiryView } from "./change-inquiry.js";
import { information } from "./project-information.js";
import { revisionLetter } from "./project-presentation.js";
import {
  action,
  bar,
  control,
  editor,
  operations,
  photos,
  toggle,
} from "./change-part-controls.js";
import { node } from "./workshop-ui.js";

const status = {
  open: "Inquiry",
  closed: "Inquiry closed",
  requested: "Review requested",
  details: "More information requested",
  declined: "Request declined",
  accepted: "Accepted into draft",
  released: "Released",
};
export function label(record) {
  if (record.state === "open") {
    const answered = record.questions.filter(
      (q) => q.state === "answered",
    ).length;
    return (
      "Inquiry · " + answered + " of " + record.questions.length + " answered"
    );
  }
  if (record.state === "released")
    return "Released " + revisionLetter(record.issuedLevel);
  return status[record.state] || "Earlier request";
}

function operation(scope, id) {
  return id
    ? scope.operations.find((row) => row.id === id)?.title ||
        "Earlier operation"
    : "Part overall";
}
function link(text, href) {
  const a = node("a", text);
  a.href = href;
  return a;
}
function related({ ctx, scope }, record) {
  const result = [];
  const reference = (partId, changeId, role) => {
    const source = ctx.client.state.libraryItems.find(
      (row) => row.partId === partId,
    );
    result.push([
      role,
      link(
        source
          ? source.part_number + " · " + source.name
          : "Open related request",
        changeHref(partId, { change: changeId }),
      ),
    ]);
  };
  if (record.linkedFrom)
    reference(
      record.linkedFrom.partId,
      record.linkedFrom.changeId,
      "Linked from",
    );
  for (const target of scope.linkedRequests || [])
    if (target.fromChangeId === record.id)
      reference(
        target.partId,
        target.changeId,
        "Linked request · " + (status[target.state] || target.state),
      );
  return result;
}

const notices = {
  inquiry: "Inquiry sent",
  request: "Request sent",
  initiate: "Change initiated",
  close: "Inquiry closed",
  reply: "Inquiry reply",
  convert: "Inquiry converted",
  accept: "Accepted into draft",
  details: "Details requested",
  decline: "Request declined",
  resubmit: "Request resubmitted",
  complete: "Action completed",
  concern: "Concern raised",
  resolve: "Concern reviewed",
  flag: "Operation flagged",
  checklist: "Checklist updated",
  release: "Revision released",
  transfer: "Duties transferred",
  rename: "Person renamed",
};
function timeline(model, record) {
  const { ctx, scope } = model;
  const panel = window.BSUI.section({
    title: "Decision history",
    count: record.history.length,
    countLabel: ["entry", "entries"],
  });
  for (const event of [...record.history].reverse()) {
    const name =
      event.participantName || personName(scope, event.participantId);
    panel.body.append(
      information(notices[event.action] || "Change recorded", [
        ["Date", new Date(event.at).toLocaleString()],
        ["Participant", name],
        ["Recorded by", event.recordedByName],
        ["Change", event.what],
        ["Reason", event.why],
        ["Note", event.note],
        ["Images", photos(ctx, event.fileIds)],
      ]),
    );
  }
  return panel.root;
}

function requesterRows({ scope, imported }, record) {
  const live =
    !imported && ["requested", "details", "accepted"].includes(record.state);
  const opening = record.history[0];
  const current = personName(scope, record.requesterId);
  const transferred = live && opening?.participantId !== record.requesterId;
  return [
    [
      "Requested by",
      live && !transferred ? current : opening?.participantName || current,
    ],
    ...(transferred ? [["Current requester", current]] : []),
  ];
}

function recordView(model, record) {
  const { ctx, scope, source, imported } = model;
  const recipients = record.recipients
    ?.map((id) => personName(scope, id))
    .join(", ");
  const baseline =
    (record.releaseId ? "Released " : "Draft ") + revisionLetter(record.level);
  const rows = [
    ["Reason", record.why],
    ...requesterRows(model, record),
    [
      imported ? "Owner at request" : "Part owner",
      scope.ownerId && personName(scope, scope.ownerId),
    ],
    [
      "At request",
      record.releaseId && !imported
        ? link(baseline, releaseHref(source, record.releaseId))
        : baseline,
    ],
    ["Sent to", recipients],
    ["Images", photos(ctx, record.fileIds)],
    ...(!imported ? related(model, record) : []),
  ];
  const view = node("div", "", "change-body");
  view.append(information("Request details", rows));
  if (record.questions?.length)
    view.append(
      inquiryView(scope, record, {
        participantId: model.participantId,
        full: true,
        onSave: null,
      }),
    );
  view.append(timeline(model, record));
  return view;
}

function actionRow(model, row, container, write) {
  const { scope, participantId } = model;
  const mine = participantId === row.personId;
  const heading =
    (row.operation || operation(scope, row.opId)) +
    " · " +
    (row.due === "release" ? "Before release" : "Before manufacture");
  const group = node("div", "", "change-body");
  group.append(
    information(heading, [
      ["Action", row.text],
      ["Assigned to", row.personName || personName(scope, row.personId)],
      ["Originally assigned to", row.originalPersonName],
      [
        "Status",
        row.done
          ? "Complete"
          : model.imported
            ? "Incomplete at import"
            : write
              ? "Open"
              : "Proposed",
      ],
      ["Completion note", row.note],
      [
        "Completed",
        row.completedAt && new Date(row.completedAt).toLocaleString(),
      ],
    ]),
  );
  if (model.engineering && write && mine && !row.done)
    group.append(
      action("Complete", () =>
        model.command(
          "Complete action",
          "Complete",
          [["Action", row.text]],
          { action: "complete", actionId: row.id },
          "Completion note (optional)",
          false,
        ),
      ),
    );
  container.append(group);
}

function concernRow(model, row, container, write) {
  const { scope, participantId } = model;
  const judgement =
    row.resolution === "adjust"
      ? "Adjust the plan"
      : row.resolution === "proceed"
        ? "Proceed as planned"
        : "Open";
  const group = node("div", "", "change-body");
  group.append(
    information(
      (row.operation || operation(scope, row.opId)) + " · " + judgement,
      [
        ["Concern", row.note],
        ["Raised by", row.personName || personName(scope, row.personId)],
        ["Raised", row.createdAt && new Date(row.createdAt).toLocaleString()],
        ["Reviewer", row.reviewerName || personName(scope, row.reviewerId)],
        [
          "Reviewed",
          row.resolvedAt && new Date(row.resolvedAt).toLocaleString(),
        ],
        ["Reason", row.reason],
      ],
    ),
  );
  if (
    model.engineering &&
    write &&
    participantId === row.reviewerId &&
    !row.resolution
  ) {
    const decide = (resolution, title) =>
      action(title, () =>
        model.command(
          title,
          title,
          [
            ["Concern", row.note],
            [
              "Review",
              resolution === "adjust"
                ? "Recheck the plan, release actions and affected documents."
                : "The original concern stays in history.",
            ],
          ],
          { action: "resolve", resolution, concernId: row.id },
          "Decision reason",
        ),
      );
    group.append(
      bar(
        decide("adjust", "Adjust the plan"),
        decide("proceed", "Proceed as planned"),
      ),
    );
  }
  container.append(group);
}

function processEditor(model, isFlag) {
  const { scope, onSave, back, opId } = model;
  const text = isFlag ? "Flag operation" : "Raise a concern";
  const op = control("Operation", opId || "", {
    options: operations(scope, !isFlag),
    required: isFlag,
  });
  const note = control(isFlag ? "Change and expected effect" : "Concern", "", {
    type: "textarea",
    required: true,
  });
  const now = toggle("Notify now in My Work", false, () => {});
  const { form, fields } = editor(
    text,
    isFlag ? "Save flag" : "Send concern",
    () =>
      onSave({
        action: isFlag ? "flag" : "concern",
        opId: op.lastChild.value || undefined,
        note: note.lastChild.value.trim(),
        ...(isFlag && { immediate: now.firstChild.checked }),
      }),
    back,
  );
  if (scope.operations.length) fields.append(op);
  fields.append(note);
  if (isFlag)
    fields.append(
      now,
      node("p", "Otherwise the flag appears on the next review.", "muted"),
    );
  return form;
}

export function changeDetails(model, record) {
  const { ctx, scope, participantId, imported, source, opId } = model;
  const mine = !imported && participantId === record.requesterId;
  const owner =
    model.engineering && !imported && participantId === scope.ownerId;
  const active =
    !imported && ["requested", "details", "accepted"].includes(record.state);
  const approved = !imported && ["accepted", "released"].includes(record.state);
  const area = node("div", "", "change-body"),
    full = window.BSUI.section({
      title: "View full change",
      role: "change-full",
    });
  const name = personName(scope, scope.ownerId);
  const header = node(
    "div",
    "",
    record.state === "declined" ? "change-declined" : "",
  );
  header.append(node("strong", label(record)), node("p", record.what));
  if (record.history[0]?.action === "initiate" && record.state !== "released")
    header.append(node("p", "Change already made"));
  if (record.state === "declined" || record.state === "details") {
    header.append(node("p", record.reason));
    if (record.state === "declined")
      header.append(
        node("p", "Revision " + revisionLetter(record.level) + " unchanged."),
      );
  }
  area.append(header);
  if (imported) area.append(node("p", "Imported history · Read only", "muted"));
  if (record.issuedReleaseId && !imported)
    area.append(
      link(
        "Open released revision " + revisionLetter(record.issuedLevel),
        releaseHref(source, record.issuedReleaseId),
      ),
    );
  if (active && owner && record.state === "requested") {
    area.append(
      information("Review request", [
        ["Why", record.why],
        ...requesterRows(model, record),
        ["Images", photos(ctx, record.fileIds)],
      ]),
    );
    const decide = (command, title, reason, style) =>
      action(
        title,
        () =>
          model.command(
            title,
            title,
            [["Request", record.what]],
            { action: command },
            reason,
            command !== "accept",
          ),
        style,
      );
    area.append(
      bar(
        decide(
          "accept",
          "Accept into draft",
          "Review note (optional)",
          "primary",
        ),
        decide("details", "Ask for details", "Details needed"),
        decide("decline", "Decline request", "Reason for declining", "danger"),
      ),
    );
  } else if (active && record.state === "requested")
    area.append(node("p", "Waiting for " + name + " to review.", "muted"));
  if (
    model.engineering &&
    !imported &&
    mine &&
    ["details", "declined"].includes(record.state)
  )
    area.append(
      action("Resubmit request", () => model.edit("resubmit"), "primary"),
    );

  const other = node("div", "", "change-body");
  const routed = (row, id) =>
    imported || owner || (participantId === id && (!opId || opId === row.opId));
  for (const row of record.actions)
    actionRow(
      model,
      row,
      !row.done && (active || approved) && routed(row, row.personId)
        ? area
        : other,
      approved,
    );
  for (const row of record.concerns)
    concernRow(
      model,
      row,
      active &&
        !row.resolution &&
        (routed(row, row.reviewerId) || row.personId === participantId)
        ? area
        : other,
      active,
    );
  for (const flag of record.flags)
    ((active || approved) && routed(flag, flag.personId) ? area : other).append(
      information(
        (flag.operation || operation(scope, flag.opId)) + " · Operation flag",
        [
          ["Note", flag.note],
          ["Review by", flag.personName || personName(scope, flag.personId)],
          ["Notice", flag.immediate ? "Immediately" : "On next review"],
        ],
      ),
    );
  if (active) {
    const allowed =
      owner ||
      mine ||
      record.recipients.includes(participantId) ||
      scope.projectOwnerId === participantId ||
      scope.operations.some((row) => row.ownerId === participantId);
    if (allowed)
      area.append(
        bar(
          action("Raise a concern", () =>
            model.replace(processEditor(model, false)),
          ),
          owner &&
            scope.operations.length > 0 &&
            action("Flag operation", () =>
              model.replace(processEditor(model, true)),
            ),
        ),
      );
    if (record.state === "accepted" && owner) {
      const pending = record.concerns.filter((c) => !c.resolution).length;
      const actions = record.actions.filter(
        (a) => a.due === "release" && !a.done,
      ).length;
      if (pending || actions)
        area.append(
          node(
            "p",
            [
              "Before release",
              pending &&
                pending + " open " + (pending === 1 ? "concern" : "concerns"),
              actions &&
                actions +
                  " incomplete " +
                  (actions === 1 ? "action" : "actions"),
            ]
              .filter(Boolean)
              .join(" · "),
            "muted",
          ),
        );
      const open = action(
        "Review release checklist",
        () => model.review(open),
        "primary",
      );
      area.append(bar(open));
    }
  }
  if (other.childElementCount) full.body.append(other);
  full.body.append(recordView(model, record));
  area.append(full.root);
  return area;
}
