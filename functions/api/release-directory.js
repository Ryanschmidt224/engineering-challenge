import { productionOperation } from "./operation-instructions.js";
import { reviewTypes } from "./operation-reviews.js";
import { currentHeads, headJoin } from "./change-index.js";
import { matchesPin } from "./release-pins.js";
import { statement } from "./project-state.js";

// Load compact summaries in the same read transaction as the editable items.
// A workspace needs plans only for its own definitions and the exact pins it
// uses. The company directory never needs full design snapshots or file lists.
export function directoryReleases(db, ownerId, projectId) {
  return statement(
    db,
    `WITH heads AS (${currentHeads("p.owner_id=?")}),
  outstanding AS (
    SELECT h.project_id,h.item_id,json_extract(e.payload,'$.record.issuedReleaseId') AS releaseId,COUNT(*) AS pending,
     json_group_array(json_extract(a.value,'$.opId')) AS targets
    ${headJoin} JOIN json_each(e.payload,'$.record.actions') a
    WHERE json_extract(e.payload,'$.record.state')='released'
      AND json_extract(a.value,'$.due')='manufacture' AND json_extract(a.value,'$.done') IS NOT 1
    GROUP BY h.project_id,h.item_id,json_extract(e.payload,'$.record.issuedReleaseId')
  ),ranked AS (
    SELECT e.project_id,e.item_id,e.id,json_extract(e.payload,'$.level') AS level,
    row_number() OVER (PARTITION BY e.project_id,e.item_id ORDER BY json_extract(e.payload,'$.level') DESC) AS rank
    FROM engine_events e JOIN engine_projects p ON p.id=e.project_id
    WHERE e.type='part_released' AND p.owner_id=? AND p.restore_job_id IS NULL
  ), needed AS (
    SELECT r.*, r.project_id=? OR EXISTS(SELECT 1 FROM engine_item_links l
      WHERE l.project_id=? AND l.source_project_id=r.project_id AND l.source_item_id=r.item_id
      AND l.source_revision=r.level) AS here FROM ranked r
  )
  SELECT r.project_id,r.item_id,r.rank,e.id AS releaseId,r.level,e.created_at AS createdAt,
    pending.pending AS pendingActions,pending.targets AS targets,
    CASE WHEN r.here THEN (SELECT json_group_array(json_object('opId',opId,'status',status,'instructionLevel',instructionLevel,
      'instructionText',instructionText,'instructionId',instructionId,'toolingLevel',toolingLevel)) FROM (
      SELECT json_extract(a.payload,'$.opId') AS opId,coalesce(json_extract(a.payload,'$.status'),'approved') AS status,
        json_extract(a.payload,'$.instructionText') AS instructionText,json_extract(a.payload,'$.instructionId') AS instructionId,
        json_extract(a.payload,'$.instructionLevel') AS instructionLevel,json_extract(a.payload,'$.toolingLevel') AS toolingLevel,
        MAX(coalesce(json_extract(a.payload,'$.sequence'),1)) AS sequence
      FROM engine_events a WHERE a.project_id=r.project_id AND a.item_id=r.item_id
        AND a.type IN ${reviewTypes} AND json_extract(a.payload,'$.releaseId')=r.id
      GROUP BY opId)) END AS decisions,
    json_extract(e.payload,'$.releasedBy') AS releasedBy,
    json_extract(e.payload,'$.snapshot.item.name') AS name,
    json_extract(e.payload,'$.snapshot.item.short_name') AS short_name,
    CASE WHEN l.item_id IS NOT NULL THEN json_extract(e.payload,'$.snapshot.item') END AS issuedItem,
    i.name AS localName,i.short_name AS localShort,i.kind AS localKind,i.is_assembly AS assembly,
    i.is_tool AS tool,i.part_number AS number,i.fields AS fields,
    CASE WHEN r.here THEN json_extract(e.payload,'$.manufacturing') END AS plan,
    CASE WHEN r.here THEN json_extract(e.payload,'$.templates') END AS templates,
    CASE WHEN r.here THEN json_extract(e.payload,'$.snapshot.item.fields.variant.original') END AS original,
    coalesce(json_array_length(e.payload,'$.manufacturing.operations'),0) AS required,
    (SELECT COUNT(*) FROM engine_events a WHERE a.project_id=r.project_id AND a.item_id=r.item_id
       AND a.type='operation_approved' AND json_extract(a.payload,'$.releaseId')=r.id) AS approved
  FROM needed r JOIN engine_events e ON e.project_id=r.project_id AND e.id=r.id
  LEFT JOIN outstanding pending ON pending.project_id=r.project_id AND pending.item_id=r.item_id AND pending.releaseId=r.id
  LEFT JOIN engine_item_links l ON l.project_id=? AND l.source_project_id=r.project_id AND l.source_item_id=r.item_id AND l.source_revision=r.level
  LEFT JOIN engine_items i ON i.project_id=l.project_id AND i.id=l.item_id
  WHERE r.rank=1 OR l.item_id IS NOT NULL`,
    ownerId,
    ownerId,
    projectId,
    projectId,
    projectId,
  );
}

export function releaseLookup(rows) {
  const result = new Map();
  for (const {
    project_id,
    item_id,
    rank,
    plan,
    templates,
    original,
    required,
    pendingActions,
    targets,
    decisions,
    approved,
    issuedItem,
    localName,
    localShort,
    localKind,
    assembly,
    tool,
    number,
    fields,
    ...release
  } of rows) {
    const key = project_id + "/" + item_id;
    const saved = {
      ...release,
      approved: required === approved && !pendingActions,
      ...(pendingActions && { pendingActions }),
      ...(plan && {
        manufacturing: JSON.parse(plan),
        templates: JSON.parse(templates),
        originalPart: JSON.parse(original),
      }),
    };
    if (saved.manufacturing?.operations.length) {
      const current = new Map(
        JSON.parse(decisions).map((row) => [row.opId, row]),
      );
      const due = new Set(JSON.parse(targets) || []);
      const holds = [];
      saved.manufacturing.operations = saved.manufacturing.operations.map(
        (op) => {
          const review = current.get(op.id);
          if (review && ["approved", "unchanged"].includes(review.status))
            return productionOperation(op, review);
          holds.push({
            opId: op.id,
            title: op.title,
            status: due.delete(op.id) ? "action" : review?.status || "pending",
          });
          return op;
        },
      );
      if (holds.length) saved.reviewHolds = holds;
      if (due.size) saved.globalHold = true;
    }
    if (rank === 1) result.set(key, saved);
    if (
      issuedItem &&
      matchesPin(
        {
          name: localName,
          short_name: localShort,
          kind: localKind,
          is_assembly: assembly,
          is_tool: tool,
          part_number: number,
          fields: JSON.parse(fields),
          revision_level: release.level,
        },
        JSON.parse(issuedItem),
      )
    )
      result.set(key + "/" + release.level, saved);
  }
  return result;
}
