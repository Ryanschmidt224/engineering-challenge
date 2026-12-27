import { workPath } from "../work-tabs.js";
import { releaseHref } from "../part-release-status.js";
import { revisionLetter } from "../project-presentation.js";
import { node } from "../workshop-ui.js";

// Project pins may deliberately lag behind the latest release. A mismatch
// cannot fall through to a prototype build of the editable setup.
export function jobDesign(ctx, item, draft) {
  const state = ctx.client.state;
  const pin = state.libraryLinks?.find((row) => row.item_id === item.id);
  const source = state.libraryItems?.find(
    (row) =>
      row.projectId === (pin?.source_project_id || ctx.projectId) &&
      row.itemId === (pin?.source_item_id || item.id),
  );
  const latest = source?.release;
  const release = pin ? pin.release : latest;
  const imported = !!source?.importedRelease && !latest;
  const managed = imported || !!(release || latest) || pin?.release === null;
  // Only the server can distinguish an operation hold from a part-wide
  // restriction. Keep the previous gate when the response has no breakdown.
  const holds = release?.reviewHolds || [];
  const template = !!(item.fields?.assemblyConfig || source?.assemblyConfig);
  const blocked = template
    ? "Choose a numbered configuration in Parts to start a work order."
    : imported
      ? "Release the restored part before starting production."
      : pin && managed && !release
        ? "This project copy has no matching release. Review the original part before starting work."
        : release?.globalHold || (!holds.length && release?.pendingActions)
          ? "Complete the change actions due before manufacture on the released part."
          : release && !release.approved && !holds.length
            ? "Review the released operations, then refresh this page."
            : "";
  return {
    partId: source?.partId,
    releaseId: release?.releaseId || "",
    releaseLevel: release?.level,
    draftLevel: item.revision_level,
    plan: managed ? release?.manufacturing : draft,
    original: release ? release.originalPart : item.fields?.variant?.original,
    template,
    blocked,
    holds,
    allHeld:
      !!holds.length &&
      release.manufacturing?.operations.every((op) =>
        holds.some((hold) => hold.opId === op.id),
      ),
    managed,
    pinned: !!pin,
  };
}

export function designLabel(job) {
  if (job.releaseLevel) return "Rev " + revisionLetter(job.releaseLevel);
  if (job.draftLevel) return "Draft " + revisionLetter(job.draftLevel);
  return "Unrecorded";
}

export function designLink(job) {
  if (!job.releaseId || !job.partId)
    return node(
      "span",
      job.draftLevel
        ? "Prototype · " + designLabel(job)
        : "Revision not recorded",
      "mfg-secondary",
    );
  const link = node("a", "Released " + designLabel(job));
  link.href = releaseHref(job, job.releaseId);
  link.target = "_blank";
  link.rel = "noopener";
  link.title = "Open the released design and manufacturing review in a new tab";
  return link;
}

export function reviewLink(job, opId, label = "Revision Reviews") {
  const link = node("a", label);
  link.href = workPath("reviews", "", {
    ...(job.partId && { partId: job.partId }),
    ...(job.releaseId && { releaseId: job.releaseId }),
    ...(opId && { opId }),
  });
  link.target = "_blank";
  link.rel = "noopener";
  link.title =
    "Open revision reviews in a new tab. Refresh this page after review.";
  return link;
}

export function holdSummary(design, batch = false) {
  const summary = node("div", "", "wo-holds");
  const lead = batch
    ? "Review the released operations before starting a batch."
    : design.allHeld
      ? "Review the released operations before starting work."
      : "Only approved operations can proceed.";
  const labels = {
    pending: "Not reviewed",
    deferred: "Deferred until manufacture",
    attention: "Needs attention",
    action: "Change action due",
  };
  summary.append(lead, " ", reviewLink(design));
  const rows = node("details");
  rows.append(node("summary", design.holds.length + " on hold"));
  for (const hold of design.holds) {
    const row = node("div");
    row.append(
      reviewLink(design, hold.opId, hold.title),
      " · ",
      labels[hold.status] || "Review required",
    );
    rows.append(row);
  }
  summary.append(rows);
  return summary;
}
