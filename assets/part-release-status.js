import { featureVisibility } from "./feature-visibility.js";
import { partHref } from "./part-links.js";
import { revisionLetter } from "./project-presentation.js";
import { node } from "./workshop-ui.js";

// Only the original definition advances a release. Pinned project copies keep
// their own placement and must never be treated as the newest original.
export function releaseSource(ctx, item) {
  return ctx.client.state.libraryItems?.find(
    (row) => row.projectId === ctx.projectId && row.itemId === item.id,
  );
}

export function controlledDraft(ctx, item) {
  const source = releaseSource(ctx, item);
  return !!(source?.release || source?.changeCounts?.changes);
}

export function releaseHref(source, releaseId) {
  const directory = new URLSearchParams(location.search).get("list");
  return (
    partHref(source, { directory }) +
    (releaseId ? "&release=" + encodeURIComponent(releaseId) : "")
  );
}

export function draftIdentity(ctx, item) {
  const source = releaseSource(ctx, item),
    label = node(
      "p",
      item.part_number + (item.kind === "code" ? " · Software" : ""),
      "muted",
    );
  if (source?.release) {
    const link = node("a", "Released " + revisionLetter(source.release.level));
    link.href = releaseHref(source, source.release.releaseId);
    link.title = featureVisibility().production
      ? "View the current release and manufacturing reviews"
      : "View the current release";
    label.append(" · ", link);
    if (featureVisibility().production && source.release.approved === false) {
      const review = node("a", "Review operations");
      review.href = link.href + "#operation-reviews";
      label.append(" · ", review);
    }
  }
  label.append(
    " · Revision " +
      revisionLetter(item.revision_level || 1) +
      " (working draft)",
  );
  return label;
}
