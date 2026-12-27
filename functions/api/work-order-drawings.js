import {
  drawingVersion,
  releasedDrawings,
  specIssues,
  specSummary,
} from "../../assets/manufacturing/spec-model.js";
import { canonicalJSON, sha256 } from "./project-command.js";
import { rows } from "./project-state.js";

// Verification and purchasing must agree on which PDFs belong to the
// operation. A support file with the right name is not a part drawing.
export const liveDrawings = `SELECT m.item_id,f.id,f.name FROM engine_media m JOIN engine_files f
  ON f.project_id=m.project_id AND f.id=m.file_id
  WHERE m.project_id=? AND m.role='drawing' AND m.active=1 AND f.state='ready'
  AND lower(f.name) LIKE '%.pdf' AND lower(f.content_type) IN ('','application/pdf','application/octet-stream')`;

function reject(message) {
  throw Object.assign(Error(message), { status: 409 });
}

export async function checkOrderDrawing(
  db,
  state,
  order,
  op,
  command,
  team,
  now,
) {
  const { verifyDrawing, drawingId } = command;
  if (
    typeof verifyDrawing !== "boolean" ||
    !drawingId ||
    drawingId !== op.specs?.drawingId
  )
    reject("Review the selected drawing for this operation.");
  // A released design keeps its original PDF even when newer revisions
  // exist. Prototype orders use only the active drawings of this part.
  const files = order.releaseId
    ? releasedDrawings(order)
    : await rows(
        db,
        liveDrawings + " AND m.item_id=?",
        order.projectId,
        order.itemId,
      );
  const before = { ...op };
  if (verifyDrawing) {
    const version = drawingVersion(files);
    if (
      !files.some((file) => file.id === drawingId) ||
      command.drawingVersion !== version
    )
      reject("Drawings changed. Refresh and check the current PDF.");
    const [issue] = specIssues(op.specs, files);
    if (issue) reject(issue);
    op.drawingCheck = { by: team.actorName, at: now, drawingId, version };
  } else delete op.drawingCheck;

  // A material order can already have an automatic draft. Update only its
  // verification warning, and only if its specifications are still current.
  // Issued orders and buyer-selected attachments must stay as they were.
  if (team.features?.purchasing === false) return;
  for (const po of state.orders) {
    if (!po.routeOrder || po.status !== "draft") continue;
    for (const line of po.lines) {
      if (
        line.workOrderId !== order.id ||
        line.opId !== op.id ||
        !line.specState
      )
        continue;
      const prior = await specifications(before, files, order.id);
      if (line.specState.revision !== prior.specState.revision) continue;
      line.specState = (await specifications(op, files, order.id)).specState;
    }
  }
}

// Build every specification from the authoritative saved operation. Keep
// the warning and revision out of the shared list of printed name/value pairs.
export async function specifications(op, drawings, workOrderId) {
  if (!op?.specs) return {};
  // A legacy setup signature remains historical context. The buyer needs
  // the check recorded on this job and for its selected drawing.
  const specs = workOrderId
    ? {
        ...op.specs,
        verified:
          op.drawingCheck?.drawingId === op.specs.drawingId
            ? op.drawingCheck
            : undefined,
      }
    : op.specs;
  const summary = specSummary(specs, drawings || []);
  const { entries, drawingIds, issues, unverified } = summary;
  return {
    specs: entries,
    specState: {
      revision: await sha256(
        canonicalJSON({
          summary,
          drawingId: op.specs.drawingId,
          files: drawingVersion(drawings || []),
        }),
      ),
      manualDrawing: !!(
        op.specs.drawingId &&
        op.specs.fields.some((f) => f.share && f.seeDrawing) &&
        !drawingIds.includes(op.specs.drawingId)
      ),
      drawingIds,
      issues,
      unverified,
    },
  };
}
