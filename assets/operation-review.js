import { featureVisibility } from "./feature-visibility.js";
import { changeHref } from "./change-client.js";
import { beginActivity } from "./activity-feedback.js";
import { action, control, editor } from "./change-part-controls.js";
import { createProjectClient } from "./project-client.js";
import { fileLink, information } from "./project-information.js";
import { revisionLetter } from "./project-presentation.js";
import { documentSource } from "./release-sources.js";
import { node } from "./workshop-ui.js";

export const reviewLabels = {
  pending: "Not reviewed",
  deferred: "Defer until manufacture",
  attention: "Needs attention",
  unchanged: "Reviewed, no changes needed",
  approved: "Complete and approve",
};

export function reviewStatus(review) {
  if (review.status === "unchanged") return "Approved · No changes";
  if (review.approvedAt || review.status === "approved") return "Approved";
  if (review.status === "deferred") return "Deferred";
  return reviewLabels[review.status] || reviewLabels.pending;
}

export function reviewVersions(review) {
  const versions = ["Instructions " + revisionLetter(review.instructionLevel)];
  if (review.toolingLevel)
    versions.push("Tooling " + revisionLetter(review.toolingLevel));
  return versions.join(" · ");
}

function download(release, id) {
  const file = release.files.find((file) => file.id === id);
  return file ? fileLink(release, file) : "File unavailable";
}

function detailRows(release, op, group) {
  const rows = [];
  for (const detail of group.details || []) {
    const copy = release.external?.find(
      (row) => row.source === documentSource(op, group, detail),
    );
    if (copy) {
      rows.push(["Document", download(release, copy.fileId)]);
    } else if (detail.kind === "instructions") {
      const template = release.templates.find((t) => t.id === detail.value);
      rows.push([
        template?.name || "Instructions",
        template?.text || "Template unavailable",
      ]);
    } else if (detail.kind === "photo") {
      rows.push(["Photo", download(release, detail.value)]);
    } else {
      const label = {
        fixture: "Fixture",
        tool: "Tool",
        procedure: "Instructions",
        note: "Note",
      }[detail.kind];
      if (label)
        rows.push([
          label,
          [detail.title, detail.checklistNote, detail.value]
            .filter(Boolean)
            .join(" · "),
        ]);
    }
    for (const id of detail.photoIds || [])
      rows.push(["Photo", download(release, id)]);
  }
  return rows;
}

function operationRows(release, op) {
  const { team, purchasing } = featureVisibility();
  const rows = [
    [
      "Source",
      op.source === "outside"
        ? purchasing
          ? "Outside vendor"
          : "Outside"
        : "In house",
    ],
    ...(team ? [["Assigned at release", op.assignee]] : []),
    ...(purchasing ? [["Vendor", op.vendor]] : []),
    ["Setup (min)", op.setup],
    ["Machine (min)", op.machine],
    ["Labor (min)", op.labor],
  ];
  const specs = op.specs;
  if (
    specs?.drawingId &&
    !specs.fields.some(
      (f) => f.type === "document" && f.value === specs.drawingId,
    )
  )
    rows.push(["Drawing", download(release, specs.drawingId)]);
  for (const spec of specs?.fields || []) {
    const value = spec.seeDrawing
      ? "See drawing"
      : spec.type === "document" && spec.value
        ? download(release, spec.value)
        : spec.value;
    rows.push([spec.label, value]);
  }
  if (specs?.verified)
    rows.push([
      "Drawing verified",
      specs.verified.by + " · " + new Date(specs.verified.at).toLocaleString(),
    ]);
  rows.push(...detailRows(release, op, op));
  return rows;
}

function reviewRecord(row) {
  const when = row.reviewedAt || row.approvedAt,
    recorder = row.recordedBy || row.approvedBy;
  return [
    ["Reviewed by", row.reviewedBy || row.approvedBy],
    [
      "Recorded by",
      row.reviewedBy && recorder !== row.reviewedBy ? recorder : null,
    ],
    ["Date", when && new Date(when).toLocaleString()],
    ["Review note", row.note],
  ];
}

// Only show copies from the issued package. The current separately approved
// shop instructions supplement the setup without changing the issued design.
export function reviewEvidence(release, review) {
  const root = node("div", "", "operation-review");
  const op = release.manufacturing?.operations.find(
    (op) => op.id === review.id,
  );
  root.append(node("p", reviewVersions(review), "muted"));
  function notice(row, title, text, label) {
    if (row.opId && row.opId !== review.id) return;
    const line = window.BSUI.fieldRow(title, text);
    if (
      featureVisibility().team &&
      !release.imported &&
      release.partId &&
      row.changeId
    ) {
      const link = node("a", label);
      link.href = changeHref(release.partId, {
        change: row.changeId,
        person: row.personId,
      });
      line.body.append(" · ", link);
    }
    root.append(line.root);
  }
  for (const flag of release.flags || [])
    notice(flag, "Engineering flag", flag.note, "View request");
  for (const action of release.pendingActions || [])
    notice(action, "Before manufacture", action.text, "Open action");
  if (op) {
    const rows = operationRows(release, op);
    if (
      featureVisibility().team &&
      review.ownerId &&
      review.ownerId !== review.reviewerId
    )
      rows.unshift(["Owner at release", review.owner]);
    if (review.instructionText)
      rows.push(["Shop instructions", review.instructionText]);
    root.append(information("Operation", rows));
    for (const [i, setup] of (op.setups || []).entries())
      root.append(
        information(
          setup.title || "Setup " + (i + 1),
          detailRows(release, op, setup),
        ),
      );
  }
  if (review.approvedAt || review.reviewedAt)
    root.append(
      information(
        reviewStatus(review) + " · Revision " + revisionLetter(release.level),
        reviewRecord(review),
      ),
    );
  if (review.history?.length > 1) {
    const history = window.BSUI.section({
      title: "Review history",
      role: "review-history",
      count: review.history.length,
    });
    for (const row of review.history.slice().reverse()) {
      const version = revisionLetter(row.instructionLevel);
      history.body.append(
        information(
          reviewStatus(row) + (version ? " · Instructions " + version : ""),
          [...reviewRecord(row), ["Shop instructions", row.instructionText]],
        ),
      );
    }
    root.append(history.root);
  }
  return root;
}

export function reviewFields(release, review, initial = "") {
  const issued = !!review.approvedAt;
  const root = node("div", "", "operation-review-fields");
  const options = [{ value: "", label: "Choose a decision" }];
  for (const [value, label] of Object.entries(reviewLabels)) {
    if (value === "pending" && (!review.status || review.status === "pending"))
      continue;
    if (
      value === "deferred" &&
      (review.status === "deferred" || review.orders?.length)
    )
      continue;
    options.push({ value, label });
  }
  const decision = control(
      "Review decision",
      issued ? "approved" : initial,
      { options, required: true },
      update,
    ),
    guidance = node("p", "", "muted"),
    instructions = control("Shop instructions", review.instructionText || "", {
      type: "textarea",
    }),
    note = control("Review note (optional)", "", {
      type: "textarea",
      maxLength: 5000,
    });
  instructions.lastChild.rows = 4;
  instructions.lastChild.placeholder =
    "Add instructions for this operation only";
  if (featureVisibility().team)
    root.append(
      node("p", "Reviewer · " + (review.reviewer || "Administrator")),
    );
  if (initial && review.note)
    root.append(window.BSUI.fieldRow("Previous note", review.note).root);
  if (!issued && review.orders?.length)
    root.append(node("p", "Work is waiting for this operation’s approval."));
  if (!issued) root.append(decision);
  root.append(guidance, instructions, note);
  function update() {
    const status = decision.lastChild.value;
    const required = status === "attention";
    guidance.textContent =
      {
        pending:
          "Return this operation to the review queue. It will stay on hold.",
        deferred:
          "This operation stays on hold. Its review will return when work is scheduled.",
        attention:
          "Describe what the operation owner must address before approval.",
        unchanged:
          "Approve this operation for revision " +
          revisionLetter(release.level) +
          " using the existing instructions and tooling.",
        approved: issued
          ? "Update the supplemental shop instructions for future work. Clearing the field removes the supplement. The part revision stays the same."
          : "Approve the setup and tooling. Add shop instructions if needed. They supplement the issued setup and have their own revision.",
      }[status] || "";
    instructions.hidden = status !== "approved";
    note.hidden = !status;
    note.firstChild.textContent = required
      ? "Review note"
      : "Review note (optional)";
    note.lastChild.required = required;
  }
  update();
  function collect() {
    const status = decision.lastChild.value;
    const data = {
      releaseId: release.releaseId,
      opId: review.id,
      status,
      note: note.lastChild.value.trim(),
      participantId: review.reviewerId,
      routingVersion: release.routingVersion,
    };
    if (!status) throw Error("Choose a review decision.");
    if (status === "attention" && !data.note)
      throw Error("Describe what needs attention.");
    const next = instructions.lastChild.value.trim();
    if (next !== (review.instructionText || "")) {
      if (status !== "approved")
        throw Error(
          "Select Complete and approve to save changed shop instructions.",
        );
      data.instructionText = next;
      data.expectedInstructionLevel = review.instructionLevel;
    } else if (issued) {
      throw Error(
        "Change the shop instructions before approving a new version.",
      );
    }
    return data;
  }
  return {
    root,
    collect,
    decision: decision.lastChild,
    focus: () => instructions.lastChild.focus(),
    reset() {
      instructions.lastChild.value = review.instructionText || "";
      note.lastChild.value = "";
    },
  };
}

// Keep one client per open form so retrying a lost response uses the same
// operation ID and the project revision shown to the reviewer.
export function operationReview(release, review, onSaved) {
  const root = reviewEvidence(release, review);
  if (release.imported) return root;
  const client = createProjectClient();
  const fields = reviewFields(release, review);
  const save = async () => {
    const data = fields.collect();
    const done = beginActivity(root, "Saving review…");
    try {
      const result = await client.write(
        release.projectId,
        "/items/" + release.itemId + "/approvals",
        "POST",
        data,
        release.revision,
      );
      await onSaved(result);
      client.acknowledge(release.projectId);
    } finally {
      done();
    }
  };
  const edit = editor(
    review.approvedAt ? "Revise instructions" : "Record a review",
    "Save review",
    save,
  );
  edit.form.classList.add("operation-review-form");
  edit.fields.append(fields.root);
  if (review.approvedAt) {
    const toggle = action("Revise instructions", () => {
      edit.form.hidden = false;
      toggle.hidden = true;
      fields.focus();
    });
    edit.form.hidden = true;
    edit.actions.append(
      action("Cancel", () => {
        edit.form.hidden = true;
        fields.reset();
        edit.form.querySelector('[role="alert"]').textContent = "";
        toggle.hidden = false;
        toggle.focus();
      }),
    );
    root.append(toggle);
  }
  root.append(edit.form);
  return root;
}
