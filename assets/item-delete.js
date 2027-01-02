import { loadOrganization } from "./part-organization.js";

const title = (item) => item.part_number + " · " + item.name;
const path = (item) => "/occurrences/" + item.occurrenceId + "/delete";
const count = (n) => n + (n === 1 ? " part" : " parts");

// Deleting a placement is not the same as deleting a part. Only unused,
// standalone originals may be removed through a directory selection.
export async function deleteParts(items, client) {
  const revisions = new Map();
  let organizationRevision;
  const approved = await window.BSConfirmation.open({
    title: "Permanently delete " + count(items.length) + "?",
    danger: true,
    confirmLabel: "Delete " + count(items.length),
    message: [
      "This removes each part, its instructions, records, attachments and history. Its part numbers will be retired. Deletion cannot be undone. Earlier backups may retain copies.",
      items.map(title).join("\n"),
    ].join("\n\n"),
    async check() {
      revisions.clear();
      const organization = await loadOrganization();
      organizationRevision = organization.revision;
      const grouped = new Set([
        ...organization.collections.flatMap((c) => c.partIds),
        ...organization.commonStock,
      ]);
      for (const item of items) {
        const blocked = (reason) => ({
          allowed: false,
          reason: title(item) + " — " + reason,
        });
        if (
          !item.standalone ||
          !item.partId ||
          !item.occurrenceId ||
          item.uses.length ||
          item.components?.length ||
          item.productId ||
          item.release ||
          item.stockIds?.length ||
          item.importedRelease
        )
          return blocked(
            "Only unused, standalone originals can be deleted here.",
          );
        if (grouped.has(item.partId))
          return blocked(
            "Remove this part from its collections or common stock first.",
          );
        const result = await client.request(
          "/" + item.projectId + path(item) + "-preview",
        );
        if (!result.allowed || !result.eraseDefinition)
          return blocked(
            result.reason || "Other placements still use this part.",
          );
        if (
          !result.revision ||
          result.partNumber !== item.part_number ||
          (revisions.has(item.projectId) &&
            revisions.get(item.projectId) !== result.revision)
        )
          return blocked("Parts changed. Reload the list before deleting.");
        revisions.set(item.projectId, result.revision);
      }
      return { allowed: true };
    },
  });
  if (!approved) return;
  if ((await loadOrganization()).revision !== organizationRevision)
    throw Error("Collections changed. Review your selection before deleting.");
  // Consecutive originals often share a storage revision. Advance only
  // from receipts for this selection, never across an unrelated edit.
  let done = 0;
  for (const item of items) {
    try {
      const result = await client.write(
        item.projectId,
        path(item),
        "POST",
        {
          title: item.name,
          partId: item.partId,
        },
        revisions.get(item.projectId),
      );
      if (!result.itemDeleted) throw Error("Check the remaining placements.");
      revisions.set(item.projectId, result.revision);
      done++;
    } catch (err) {
      return (
        "Confirmed deletion of " +
        count(done) +
        ". Stopped at " +
        title(item) +
        ". " +
        err.message +
        " Review the refreshed list."
      );
    }
  }
  return "Deleted " + count(done) + ".";
}
