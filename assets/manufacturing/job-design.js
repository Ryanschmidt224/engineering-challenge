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
  const blocked = imported
    ? "Release the restored part before starting production."
    : pin && managed && !release
      ? "This project copy has no matching release. Review the original part before starting work."
      : release?.pendingActions
        ? "Complete the change actions due before manufacture on the released part."
        : release && !release.approved
          ? "Review the released operations, then refresh this page."
          : "";
  return {
    partId: source?.partId,
    releaseId: release?.releaseId || "",
    releaseLevel: release?.level,
    draftLevel: item.revision_level,
    plan: managed ? release?.manufacturing : draft,
    original: release ? release.originalPart : item.fields?.variant?.original,
    blocked,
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
