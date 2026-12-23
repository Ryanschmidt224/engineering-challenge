import { freezeComposition } from "./release-composition.js";
import { instructionTree } from "../../assets/project-instruction-model.js";
import {
  releaseSources,
  documentSource,
  releaseFileLimit,
  releaseCopyType,
  checkReleaseFile,
} from "../../assets/release-sources.js";
import {
  manufacturingReferences,
  normalizeManufacturing,
} from "../../assets/manufacturing/model.js";
import { decode, rows, statement, uuid } from "./project-state.js";
import { captureProjectPart } from "./project-part-snapshot.js";

// Every live reference must have its own deliberate choice. A previous send
// to a supplier, a matching filename or a changed share link is not proof of
// what was approved. Only immutable, admitted objects can become downloads.
function selectedFiles(item, fileIds) {
  if (!Array.isArray(fileIds) || fileIds.length > releaseFileLimit)
    throw Error("Choose up to " + releaseFileLimit + " release copies.");
  const assigned = new Map(),
    ids = new Set();
  for (const entry of fileIds) {
    const fileId = typeof entry === "string" ? entry : entry?.fileId;
    if (!uuid(fileId) || ids.has(fileId))
      throw Error("Choose distinct uploaded files for this release.");
    ids.add(fileId);
    if (typeof entry === "string") continue;
    if (typeof entry.source !== "string" || assigned.has(entry.source))
      throw Error("Choose one release copy per source.");
    assigned.set(entry.source, fileId);
  }
  const external = releaseSources(item).map((row) => {
    const fileId = assigned.get(row.source);
    if (!fileId)
      throw Error(
        "Upload a release copy for " + row.name + " before releasing.",
      );
    assigned.delete(row.source);
    return { ...row, fileId };
  });
  if (assigned.size)
    throw Error("A release source changed. Reload the saved part.");
  return { ids, external };
}

function attachmentKind(name) {
  if (/\.(?:mcamx?|mcx?|nc|cnc|tap|gcode)$/i.test(name)) return "CAM";
  if (/\.(?:hex|bin|uf2|elf)$/i.test(name)) return "Firmware";
  if (/setup[ _-]*(?:sheet|instructions)/i.test(name)) return "Setup sheet";
  return "Release attachment";
}

function manufacturingSetup(item, project, drawings, attach) {
  if (!item.fields.manufacturing) return { manufacturing: null, templates: [] };
  const manufacturing = normalizeManufacturing(item.fields.manufacturing);
  if (manufacturing.operations.length && !manufacturing.workOrders)
    throw Error(
      "In Manufacturing, select Use work orders before releasing this part.",
    );
  // Never seed the next work order with progress or quantities already made.
  manufacturing.builds = [];
  delete manufacturing.previousRun;
  // Shop notes follow the original part, never the signed routing.
  delete manufacturing.partNotes;
  for (const op of manufacturing.operations) {
    delete op.partNotes;
    delete op.progress;
    const specs = op.specs;
    if (!specs) continue;
    const selected = [
      specs.drawingId,
      ...specs.fields.filter((f) => f.type === "document").map((f) => f.value),
    ];
    if (selected.some((id) => id && !drawings.has(id)))
      throw Error(
        "Choose a current PDF drawing for " + op.title + " before releasing.",
      );
  }
  for (const id of manufacturingReferences(manufacturing, "photo"))
    attach(id, "Manufacturing photo");
  const refs = new Set(manufacturingReferences(manufacturing, "instructions"));
  const overview =
    typeof project.overview === "string"
      ? JSON.parse(project.overview || "{}")
      : project.overview;
  const templates = (overview?.manufacturingTemplates || []).filter((row) =>
    refs.has(row.id),
  );
  if (templates.length !== refs.size)
    throw Error(
      "Choose a saved instruction template for each manufacturing operation.",
    );
  return { manufacturing, templates: structuredClone(templates) };
}

// Linked documents are frozen as uploads in the release manifest. Work orders
// know text notes, so keep the relevant filename beside its operation/setup.
function freezeDocuments(manufacturing, external, files) {
  const bySource = new Map(external.map((row) => [row.source, row.fileId]));
  for (const op of manufacturing?.operations || []) {
    for (const group of [op, ...(op.setups || [])]) {
      group.details = group.details.map((detail) => {
        if (detail.kind !== "document") return detail;
        const fileId = bySource.get(documentSource(op, group, detail));
        const label = detail.name ? detail.name + " · " : "";
        return {
          id: detail.id,
          kind: "note",
          value: label + "Release file " + files.get(fileId).name,
        };
      });
    }
  }
}

// Called under the same project revision check as captureProjectPart. File
// references are linked to the release event in that single atomic command.
export async function releasePackage(
  db,
  project,
  item,
  occurrence,
  fileIds = [],
  snapshot = null,
) {
  const { ids, external } = selectedFiles(item, fileIds);
  const [media, engineering, steps, sent] = (
    await db.batch([
      statement(
        db,
        "SELECT file_id,role,caption FROM engine_media WHERE project_id=? AND item_id=? AND active=1 ORDER BY sort_order,id",
        project.id,
        item.id,
      ),
      statement(
        db,
        "SELECT file_id FROM engine_file_links WHERE project_id=? AND item_id=? AND role='engineering' AND active=1",
        project.id,
        item.id,
      ),
      statement(
        db,
        "SELECT id,photo_ids,revision_level,is_group,parent_id,retired_at FROM engine_steps WHERE project_id=? AND item_id=? ORDER BY sort_order,id",
        project.id,
        item.id,
      ),
      statement(
        db,
        "SELECT id FROM engine_events WHERE project_id=? AND item_id=? AND type='cad_sent' ORDER BY created_at,id",
        project.id,
        item.id,
      ),
    ])
  ).map((result) => result.results);
  const references = new Map();
  function attach(id, kind, caption = "") {
    if (!uuid(id))
      throw Error(
        "A file reference is invalid. Check the saved files before releasing.",
      );
    if (!references.has(id) || kind === "drawing")
      references.set(id, { kind, ...(caption ? { caption } : {}) });
  }
  const drawings = new Set();
  for (const row of media) {
    if (row.role === "drawing") drawings.add(row.file_id);
    attach(row.file_id, row.role, row.caption);
  }
  for (const { file_id } of engineering) attach(file_id, "Engineering file");
  for (const row of item.fields.code?.sources || [])
    if (row.fileId) attach(row.fileId, "Software", row.name);
  const instructions = steps
    .filter(instructionTree(steps).active)
    .map((step) => {
      const { id, photo_ids, revision_level } = decode(step);
      return { id, photo_ids, revision_level };
    });
  for (const step of instructions)
    for (const id of step.photo_ids || []) attach(id, "Instruction photo");
  const { manufacturing, templates } = manufacturingSetup(
    item,
    project,
    drawings,
    attach,
  );
  const copies = new Map(external.map((row) => [row.fileId, row]));
  for (const id of ids) {
    if (references.has(id))
      throw Error("Choose a separate archive copy for each external file.");
    attach(id, copies.get(id)?.kind || "Release attachment");
  }
  const stored = references.size
    ? await rows(
        db,
        "SELECT id,name,content_type,size,sha256 FROM engine_files WHERE project_id=? AND state='ready' AND id IN (SELECT value FROM json_each(?))",
        project.id,
        JSON.stringify([...references.keys()]),
      )
    : [];
  const byId = new Map(stored.map((file) => [file.id, file]));
  const files = Array.from(references, ([id, reference]) => {
    const file = byId.get(id);
    if (!file || !file.size || !/^[a-f0-9]{64}$/.test(file.sha256))
      throw Error("A release file is missing, empty or still uploading.");
    if (ids.has(id)) {
      if (file.content_type !== releaseCopyType)
        throw Error(
          "Upload an archive copy for this release. Vendor records are separate.",
        );
      checkReleaseFile(file.name, file.size, copies.get(id));
      if (!copies.has(id)) reference.kind = attachmentKind(file.name);
    }
    return { ...file, ...reference };
  });
  freezeDocuments(manufacturing, external, byId);
  if (item.is_assembly && !snapshot)
    snapshot = (await captureProjectPart(db, project, item, occurrence))
      .snapshot;
  const dependencies = await freezeComposition(db, project, snapshot);
  return {
    files,
    external,
    manufacturing,
    templates,
    instructions,
    dependencies,
    vendorSendIds: sent.map((row) => row.id),
  };
}
