import { workspaceFeatures } from "./workspace-features.js";
import {
  archivedName,
  isCadModelName,
  vendorCopyType,
} from "../../assets/cad-vendor-model.js";

import { commitProjectCommand } from "./project-command.js";
import {
  addEvent,
  addFileLinks,
  itemContext,
  readyFiles,
  rows,
  text,
} from "./project-state.js";

export async function recordCadModel(db, input, project, id, data, owner) {
  const { item, occurrence } = await itemContext(db, project.id, id, {
    occurrenceId: data.occurrenceId,
    requireOccurrence: true,
  });
  if (item.kind !== "part") throw Error("Choose a physical part or assembly.");
  const revision = text(data.revision, 40, "Revision", true)
    .replace(/^rev(?:ision)?(?:\s+|$)/i, "")
    .trim();
  if (!revision || /[\x00-\x1f\x7f<>:"/\\|?*]/.test(revision))
    throw Error("Choose a revision that is valid in a file name.");
  const [file] = await readyFiles(db, project.id, [data.fileId]);
  if (
    file.content_type !== vendorCopyType ||
    !file.size ||
    !isCadModelName(file.name)
  )
    throw Error("Choose a CAD model to save.");
  const prior = (
    await rows(
      db,
      "SELECT id,payload FROM engine_events WHERE project_id=? AND item_id=? AND type='cad_model' ORDER BY created_at DESC,id DESC",
      project.id,
      id,
    )
  ).map((row) => ({ id: row.id, ...JSON.parse(row.payload) }));
  // Reusing an older revision is still a same-revision change, even if a
  // newer revision was saved in between. The comparison is of bytes only.
  const same = prior.find(
    (p) => p.revision.toUpperCase() === revision.toUpperCase(),
  );
  const reason = text(data.reason, 1000, "Reason");
  if (same?.sha256 === file.sha256)
    throw Error(
      "This revision already has identical file contents. Reuse the saved copy.",
    );
  if (
    same &&
    (!reason || data.reviewed !== true || data.reviewedId !== same.id)
  )
    throw Error(
      "The file changed under the same revision. Review the previous copy and enter a reason.",
    );
  return commitProjectCommand(db, input, (w) => {
    const name = archivedName(file.name, revision, w.createdAt);
    // Only the unlinked upload may be named. Never relabel an attachment
    // already serving as evidence for a send or another historical record.
    w.require(
      "NOT EXISTS(SELECT 1 FROM engine_file_links WHERE project_id=? AND file_id=?)",
      project.id,
      file.id,
    );
    w.update(
      "engine_files",
      { name },
      { project_id: project.id, id: file.id, state: "ready" },
    );
    const eventId = addEvent(
      w,
      project.id,
      id,
      "cad_model",
      "Model saved on website",
      {
        source: { id, name: item.name, part_number: item.part_number },
        occurrence_id: occurrence.id,
        fileId: file.id,
        sha256: file.sha256,
        name,
        original: file.name,
        revision,
        savedBy:
          owner.displayName || owner.name || project.owner_name || "Owner",
        actorId: input.actorId,
        change: same
          ? "Same revision · file changed"
          : prior.length
            ? "New revision"
            : "Original model",
        previousId: same?.id || prior[0]?.id || null,
        reason,
      },
      name,
    );
    addFileLinks(w, project.id, { event_id: eventId }, [file]);
    return { eventId };
  });
}

// Purchase records have independent revisions and can change while the
// part editor is open. Read the issued packages only when requested, keyed
// by the exact file, so opening a part never scans the purchasing ledger.
export async function modelReleases(db, ownerId, projectId, itemId) {
  if (!(await workspaceFeatures(db)).purchasing) return [];
  const ids = new Set(
    (
      await rows(
        db,
        "SELECT json_extract(payload,'$.fileId') AS id FROM engine_events WHERE project_id=? AND item_id=? AND type='cad_model'",
        projectId,
        itemId,
      )
    ).map((row) => row.id),
  );
  if (!ids.size) return [];
  const installed = new Set(
    (
      await rows(
        db,
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('inventory_records','inventory_routes','vendor_portals')",
      )
    ).map((row) => row.name),
  );
  const result = [];
  function collect(entry, files) {
    if (!entry.at) return;
    for (const file of files || [])
      if (file.model && file.projectId === projectId && ids.has(file.fileId))
        result.push({ ...entry, fileId: file.fileId });
  }
  if (installed.has("inventory_routes")) {
    for (const row of await rows(
      db,
      "SELECT payload FROM inventory_routes WHERE owner_id=? AND kind='batches' AND json_extract(payload,'$.recordType')='vendorRequest' AND instr(payload,?)>0",
      ownerId,
      projectId,
    )) {
      const q = JSON.parse(row.payload);
      for (const request of [q, ...(q.packages || [])]) {
        if (!request.round) continue;
        for (const vendor of request.vendors)
          collect(
            {
              at: request.issuedAt,
              actor: request.issuedBy,
              vendor: vendor.name,
              number: "RFQ " + q.number,
              label: "Package " + request.round,
              ...(typeof request.check === "boolean" && {
                check: request.check ? "Complete" : "Not complete",
                checkNotes: request.checkNotes || "",
              }),
            },
            request.files,
          );
      }
    }
  }
  if (installed.has("vendor_portals") && installed.has("inventory_records")) {
    for (const row of await rows(
      db,
      `SELECT p.payload,json_extract(o.payload,'$.vendor') AS vendor,json_extract(o.payload,'$.number') AS number
    FROM vendor_portals p JOIN inventory_records o ON o.owner_id=p.owner_id AND o.kind='orders' AND o.id=p.order_id
    WHERE p.owner_id=? AND instr(p.payload,?)>0`,
      ownerId,
      projectId,
    )) {
      const portal = JSON.parse(row.payload);
      for (const release of [portal, ...portal.releases]) {
        const actor = portal.events.find(
          (e) => e.at === release.issuedAt && e.label === release.label,
        )?.actor;
        collect(
          {
            at: release.issuedAt,
            actor,
            vendor: row.vendor,
            number: row.number,
            label: release.label,
          },
          release.drawings,
        );
      }
    }
  }
  return result.sort((a, b) => b.at.localeCompare(a.at));
}
