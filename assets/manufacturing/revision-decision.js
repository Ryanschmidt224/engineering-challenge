import { node } from "../workshop-ui.js";
import { revisionLetter } from "../project-presentation.js";
import { action, edit, field, labeled, select } from "./controls.js";
import { designLabel, designLink } from "./job-design.js";

const outcomes = {
  pending: "Decision required",
  continue: "Continue",
  stop: "Stopped",
  rework: "Rework",
  scrap: "Scrapped",
};

// The release describes a change to assess. The job keeps the exact design
// (or prototype) it started with, even after a decision to continue.
export function needsDecision(job, op) {
  const hold = job.revisionHold;
  return (
    hold?.blocked && (!hold.affectedIds || hold.affectedIds.includes(op.id))
  );
}

export function revisionDecision(job, begin) {
  const hold = job.revisionHold;
  const log = job.revisionDecisions || [];
  if (!hold && !log.length) return document.createDocumentFragment();
  const box = node("div", "", "wo-decision");
  if (hold) {
    const header = node("div", "", "wo-inline");
    const title = node(
      "strong",
      outcomes[hold.decision] +
        " · " +
        (job.number || job.lot) +
        " · " +
        designLabel(job),
    );
    header.append(title);
    if (begin)
      header.append(
        action(
          hold.decision === "pending" ? "Record decision" : "Change decision",
          begin,
        ),
      );
    box.append(header);
    if (hold.blocked && hold.affectedIds?.length) {
      const waiting = job.operations.filter((op) =>
        hold.affectedIds.includes(op.id),
      );
      box.append(
        node(
          "span",
          "Waiting for this decision · " +
            waiting.map((op) => op.title).join(", "),
        ),
      );
    }
    const changes = hold.changes?.length ? hold.changes : [hold];
    for (const change of changes) {
      const row = node("div");
      row.append(
        designLink({
          partId: job.partId,
          releaseId: change.releaseId,
          releaseLevel: change.level,
        }),
        " · ",
        change.whatChanged,
      );
      if (change.whyChanged)
        row.append(node("p", change.whyChanged, "mfg-secondary"));
      box.append(row);
    }
    if (hold.note) box.append(node("p", hold.note));
  }
  if (log.length) {
    const prior = node("details");
    prior.append(node("summary", "Decision history (" + log.length + ")"));
    for (const entry of [...log].reverse()) {
      prior.append(
        node(
          "strong",
          outcomes[entry.decision] + " · Rev " + revisionLetter(entry.level),
        ),
        node(
          "span",
          " · " + entry.by + " · " + new Date(entry.at).toLocaleString(),
        ),
        node("p", entry.note),
      );
    }
    box.append(prior);
  }
  return box;
}

export function decisionForm(job, save, cancel) {
  const form = edit(node("form", "", "wo-decision"));
  form.dataset.unsavedPageEdit = "";
  const decision = select(
    "Work decision",
    [
      ["", "Choose a decision…"],
      ["continue", "Continue on " + designLabel(job)],
      ["stop", "Stop"],
      ["rework", "Rework"],
      ["scrap", "Scrap"],
    ],
    "",
  );
  decision.required = true;
  const note = field("Decision reason", "", null, {
    kind: "textarea",
    required: true,
    max: 2000,
  });
  note.rows = 3;
  const warning = node("p");
  warning.setAttribute("role", "status");
  const buttons = node("div", "", "wo-inline");
  const submit = action("Save decision");
  submit.type = "submit";
  submit.classList.add("mfg-advance");
  const units = job.quantity + " " + job.unit;
  const effects = {
    continue:
      "Keep the original design and route. Operations still awaiting approval remain on hold.",
    stop: "Pause the entire job until a new decision is recorded.",
    rework:
      "Pause the entire job. Describe the rework below, then record a new decision when it is complete.",
    scrap:
      "Close this job and scrap all " +
      units +
      ". No finished stock will be added. This cannot be undone.",
  };
  decision.onchange = () => {
    warning.textContent = effects[decision.value] || "";
    submit.textContent =
      decision.value === "scrap"
        ? "Confirm scrap of " + units
        : "Save decision";
  };
  buttons.append(action("Cancel", cancel), submit);
  form.append(
    labeled("Decision", decision),
    warning,
    labeled("Reason", note),
    buttons,
  );
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    if (!note.value.trim()) {
      note.value = "";
      note.reportValidity();
      return;
    }
    submit.disabled = true;
    form.inert = true;
    try {
      await save({
        action: "decideWork",
        ...(job.operations ? { workOrderId: job.id } : { batchId: job.id }),
        releaseId: job.revisionHold.releaseId,
        decision: decision.value,
        note: note.value.trim(),
      });
    } finally {
      form.inert = false;
      submit.disabled = false;
    }
  };
  return form;
}
