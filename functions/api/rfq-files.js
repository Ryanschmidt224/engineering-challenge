import {
  requirePdfBytes,
  requirePdfDrawing,
} from "../../assets/cad-link-model.js";
import { bytesHash } from "./project-engine-files.js";
import { sha256 } from "./project-command.js";
import { uuid } from "./project-state.js";
import { reject } from "./vendor-store.js";
import { selectDrawings, downloadDrawing } from "./vendor-files.js";

export function fileLabel({
  fileId,
  projectId,
  name,
  size,
  model,
  revision,
  partNumber,
}) {
  return {
    fileId,
    projectId,
    name,
    size,
    ...(model && { model: true, revision, partNumber }),
  };
}

// The buyer sends references only. Keep the frozen bytes if the original CAD
// record has been archived since the previous round, never a live link.
export async function freezeFiles(env, ownerId, q, refs = [], manifest = null) {
  if (
    !Array.isArray(refs) ||
    refs.length > 20 ||
    new Set(refs.map((f) => f?.fileId)).size !== refs.length
  )
    reject(400, "Choose at most 20 distinct saved files.");
  const existing = new Map(
    [...(q.files || []), ...(q.packages || []).flatMap((p) => p.files)].map(
      (f) => [f.fileId, f],
    ),
  );
  const fresh = refs.filter((f) => !existing.has(f?.fileId));
  const copies = await selectDrawings(env, ownerId, q.id, fresh, manifest);
  copies.forEach((f) => existing.set(f.fileId, f));
  return refs.map((f) => {
    const record = existing.get(f?.fileId);
    if (!record || record.projectId !== f?.projectId)
      reject(400, "Check the selected engineering files.");
    return record;
  });
}

export async function quoteAttachment(env, ownerId, q, vendor, attachment) {
  if (attachment == null) return [];
  if (
    [...vendor.messages, ...vendor.offers].filter((row) => row.files.length)
      .length >= 20
  )
    reject(409, "Attachment limit reached. Contact the buyer.");
  const { name, data } = attachment;
  if (
    typeof name !== "string" ||
    name.length > 180 ||
    /[\x00-\x1f\x7f\\/]/.test(name) ||
    typeof data !== "string" ||
    data.length > 174764
  )
    reject(400, "Choose a PDF no larger than 128 KB.");
  let bytes;
  try {
    requirePdfDrawing(name);
    bytes = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0));
    requirePdfBytes(bytes.slice(0, 16), bytes.slice(-1024));
  } catch {
    reject(400, "Choose a complete PDF document.");
  }
  if (bytes.length > 131072) reject(413, "The PDF exceeds 128 KB.");
  // The path never includes user-supplied text. Reuse the existing locked
  // download handler, including its checksum and forced attachment policy.
  const hash = await bytesHash(bytes);
  const scope = await sha256(JSON.stringify(["rfq", ownerId, q.id, vendor.id]));
  const fileId = crypto.randomUUID();
  const key = ["vendor-orders", scope, q.id, fileId, hash].join("/");
  const saved = await env.PHOTOS.put(key, bytes, {
    onlyIf: { etagDoesNotMatch: "*" },
    sha256: hash,
    httpMetadata: { contentType: "application/pdf" },
    customMetadata: { sha256: hash },
  });
  if (!saved) reject(409, "The file could not be saved. Retry the upload.");
  return [
    { fileId, projectId: q.id, name, size: bytes.length, sha256: hash, key },
  ];
}

export function rfqDownload(env, q, params, vendor) {
  const fileId = params.get("file"),
    round = Number(params.get("round") || q.round);
  if (
    !uuid(fileId) ||
    !Number.isSafeInteger(round) ||
    (vendor && round !== q.round)
  )
    reject(404, "File unavailable.");
  const request =
    round === q.round ? q : q.packages.find((p) => p.round === round);
  if (!request) reject(404, "File unavailable.");
  const rows = vendor ? [vendor] : request.vendors;
  const files = [
    ...(vendor && ["hold", "closed", "ordered"].includes(q.stage)
      ? []
      : request.files),
    ...rows.flatMap((v) =>
      [...v.messages.filter((m) => !vendor || !m.private), ...v.offers].flatMap(
        (entry) => entry.files,
      ),
    ),
  ];
  const file = files.find((f) => f.fileId === fileId);
  if (!file) reject(404, "File unavailable.");
  return downloadDrawing(env, file);
}
