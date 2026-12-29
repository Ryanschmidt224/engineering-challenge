import {
  isCadModelName,
  vendorCopyType,
} from "../../assets/cad-vendor-model.js";
// A release owns its exact files independently of a project's lifetime.
// Only the owner selects files. Vendor downloads use the saved manifest
// selected by the portal handler, never a project path from the request.
import {
  requirePdfBytes,
  requirePdfDrawing,
} from "../../assets/cad-link-model.js";
import { projectLabel } from "../../assets/project-identity.js";
import { partLabel } from "../../assets/project-presentation.js";
import { sha256 } from "./project-command.js";
import { projectDeletionPrefixes } from "./project-delete-status.js";
import { projectEngineSchemaReady } from "./project-engine-migrations.js";
import { bytesHash, MAX_ENGINE_FILE } from "./project-engine-files.js";
import { rows, uuid } from "./project-state.js";

const hashPattern = /^[a-f0-9]{64}$/;
const missing = () => fail(404, "File unavailable.");
function fail(status, message) {
  throw Object.assign(Error(message), { status });
}

// A shared part can have more than one placement. At least one full path
// to the project root has to be active for that part to appear.
const sourceQuery = `WITH RECURSIVE
  choices AS (
    SELECT project_id,item_id,file_id,created_at,NULL AS model_rev FROM engine_media WHERE active=1 AND role='drawing'
    UNION ALL
    SELECT e.project_id,e.item_id,l.file_id,e.created_at,json_extract(e.payload,'$.revision')
    FROM engine_events e JOIN engine_file_links l ON l.project_id=e.project_id AND l.event_id=e.id
    WHERE e.type='cad_model' AND l.active=1 AND l.file_id=json_extract(e.payload,'$.fileId')
  ), drawings AS (
    SELECT p.id AS projectId,p.name,n.project_number,m.item_id,m.created_at AS createdAt,
           f.id AS fileId,f.name AS filename,f.content_type,f.r2_key,f.size,f.sha256,m.model_rev
      FROM engine_projects p JOIN engine_project_numbers n ON n.project_id=p.id
      JOIN choices m ON m.project_id=p.id
      JOIN engine_files f ON f.project_id=p.id AND f.id=m.file_id
     WHERE p.owner_id=? AND p.restore_job_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)
       AND f.state='ready'
       AND (? IS NULL OR (p.id,f.id) IN (
         SELECT json_extract(value,'$.projectId'),json_extract(value,'$.fileId') FROM json_each(?)
       ))
  ), active(project_id,id,item_id) AS (
    SELECT project_id,id,item_id FROM engine_occurrences
     WHERE project_id IN (SELECT projectId FROM drawings)
       AND parent_id IS NULL AND removed_at IS NULL
    UNION ALL
    SELECT o.project_id,o.id,o.item_id FROM active a
      JOIN engine_occurrences o ON a.project_id=o.project_id AND a.id=o.parent_id
     WHERE o.removed_at IS NULL
  )
  SELECT d.*,i.name AS partName,i.short_name,i.part_number FROM drawings d
    LEFT JOIN engine_items i ON i.project_id=d.projectId AND i.id=d.item_id
   WHERE d.item_id IS NULL OR (d.projectId,i.id) IN (SELECT project_id,item_id FROM active)
      OR ((d.projectId,i.id) IN (SELECT storage_id,item_id FROM engine_company_parts)
          AND NOT EXISTS (SELECT 1 FROM engine_occurrences p WHERE p.project_id=d.projectId AND p.item_id=i.id))
      OR (d.projectId,i.id) IN (SELECT project_id,item_id FROM engine_detached_parts)
   ORDER BY d.createdAt DESC,d.projectId,d.fileId,d.item_id`;

function validFile(
  { fileId, projectId, name, size, sha256: hash, model },
  type,
) {
  if (
    !uuid(fileId) ||
    !uuid(projectId) ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > MAX_ENGINE_FILE ||
    typeof hash !== "string" ||
    !hashPattern.test(hash) ||
    typeof name !== "string" ||
    name.length > 240 ||
    /[\x00-\x1f\x7f/\\]/.test(name)
  )
    return false;
  if (model)
    return model === true && type === vendorCopyType && isCadModelName(name);
  try {
    requirePdfDrawing(name, type);
    return true;
  } catch {
    return false;
  }
}
async function available(env, ownerId, selection = null, manifest = null) {
  const db = env.WORKSHOP_DB;
  const byFile = new Map();
  if (!ownerId || !(await projectEngineSchemaReady(db))) return byFile;
  const selected = selection ? JSON.stringify(selection) : null;
  for (const row of await rows(db, sourceQuery, ownerId, selected, selected)) {
    const { projectId, fileId, filename: name, size, sha256: hash } = row;
    const file = {
      projectId,
      fileId,
      name,
      size,
      sha256: hash,
      ...(row.model_rev && {
        model: true,
        revision: row.model_rev,
        partNumber: row.part_number,
      }),
    };
    const id = projectId + "/" + fileId;
    if (manifest && !file.model) continue;
    if (byFile.has(id) || !validFile(file, row.content_type)) continue;
    // Only admit bytes in the same project-owned namespaces as its lifecycle.
    if (
      !projectDeletionPrefixes(projectId).some(
        (prefix) =>
          prefix.startsWith("project-engine/") && row.r2_key.startsWith(prefix),
      )
    )
      continue;
    const source = [
      projectLabel(row),
      row.item_id && partLabel({ ...row, name: row.partName }),
    ]
      .filter(Boolean)
      .join(" / ");
    byFile.set(id, { file, source, createdAt: row.createdAt, key: row.r2_key });
  }
  if (manifest) {
    for (const [id, row] of manifest) {
      if (!row.key || !validFile(row.file, "application/pdf")) continue;
      if (
        !projectDeletionPrefixes(row.file.projectId).some(
          (prefix) =>
            prefix.startsWith("project-engine/") && row.key.startsWith(prefix),
        )
      )
        continue;
      byFile.set(id, row);
    }
  }
  return byFile;
}

export async function drawingCatalog(env, ownerId, manifest = null) {
  const files = await available(env, ownerId, null, manifest);
  return Array.from(
    files.values(),
    ({
      file: { projectId, fileId, name, model, revision, partNumber },
      source,
      createdAt,
    }) => ({
      ...(model && { model, revision, partNumber }),
      projectId,
      fileId,
      name,
      source,
      createdAt,
    }),
  );
}

// Verify the actual bytes, including on retries and downloads. A successful
// object write or a matching size alone does not identify a released drawing.
async function verifiedAttachment(bucket, key, file) {
  const object = await bucket.get(key);
  if (!object) missing();
  if (object.size !== file.size) {
    await object.body.cancel();
    fail(409, "File size changed.");
  }
  const bytes = new Uint8Array(await object.arrayBuffer());
  if (bytes.length !== file.size || (await bytesHash(bytes)) !== file.sha256)
    fail(409, "File failed verification.");
  if (!file.model)
    try {
      requirePdfBytes(bytes.subarray(0, 16), bytes.subarray(-1024));
    } catch {
      fail(409, "The saved drawing is not a complete PDF.");
    }
  return { bytes, etag: object.etag };
}

export async function selectDrawings(
  env,
  ownerId,
  orderId,
  drawings = [],
  manifest = null,
) {
  if (!Array.isArray(drawings) || drawings.length > 20)
    fail(400, "Choose up to 20 saved files.");
  if (!drawings.length) return [];
  if (!uuid(orderId) || !ownerId) missing();
  const seen = new Set();
  const selection = drawings.map((entry) => {
    if (
      !uuid(entry?.projectId) ||
      !uuid(entry?.fileId) ||
      seen.has(entry.fileId)
    )
      fail(400, "Choose distinct saved files from the catalog.");
    seen.add(entry.fileId);
    return { projectId: entry.projectId, fileId: entry.fileId };
  });
  const sources = await available(env, ownerId, selection, manifest);
  const scope = await sha256(JSON.stringify([ownerId, orderId]));
  const chosen = selection.map(({ projectId, fileId }) => {
    const row = sources.get(projectId + "/" + fileId);
    if (!row && manifest)
      fail(
        409,
        "Choose only PDF drawings from this work order’s released revision.",
      );
    if (!row) missing();
    const key = [
      "vendor-orders",
      scope,
      projectId,
      fileId,
      row.file.sha256,
    ].join("/");
    return { source: row.key, file: { ...row.file, key } };
  });
  // Check the whole selection before writing anything. For larger sets,
  // stream the exact verified objects back from R2 using an ETag guard.
  const bucket = env.PHOTOS;
  const retain =
    chosen.reduce((sum, row) => sum + row.file.size, 0) <= MAX_ENGINE_FILE;
  for (const row of chosen) {
    const verified = await verifiedAttachment(bucket, row.source, row.file);
    if (retain) row.bytes = verified.bytes;
    else row.etag = verified.etag;
  }
  for (const { source, file, bytes, etag } of chosen) {
    const body =
      bytes ??
      (await bucket.get(source, { onlyIf: { etagMatches: etag } }))?.body;
    if (!body)
      fail(409, "The selected drawing changed. Review the files and retry.");
    const put = await bucket.put(file.key, body, {
      onlyIf: { etagDoesNotMatch: "*" },
      sha256: file.sha256,
      httpMetadata: {
        contentType: file.model
          ? "application/octet-stream"
          : "application/pdf",
      },
      customMetadata: { sha256: file.sha256 },
    });
    if (!put) await verifiedAttachment(bucket, file.key, file);
  }
  return chosen.map(({ file }) => file);
}

export async function downloadDrawing(env, drawing) {
  if (
    !drawing ||
    !validFile(drawing, drawing.model ? vendorCopyType : "application/pdf")
  )
    missing();
  const { key, fileId, projectId, name, size, sha256: hash } = drawing;
  if (
    typeof key !== "string" ||
    !/^vendor-orders\/[a-f0-9]{64}\//.test(key) ||
    key.split("/").slice(2).join("/") !== [projectId, fileId, hash].join("/")
  )
    missing();
  const { bytes } = await verifiedAttachment(env.PHOTOS, key, drawing);
  const filename = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16),
  );
  return new Response(bytes, {
    headers: {
      "content-type": drawing.model
        ? "application/octet-stream"
        : "application/pdf",
      "content-disposition": "attachment; filename*=UTF-8''" + filename,
      "content-length": String(size),
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}
