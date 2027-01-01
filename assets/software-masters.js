import { partHref } from "./part-links.js";
import { createProjectClient } from "./project-client.js";
import { maxCodeSources } from "./project-code-model.js";
import { detailsFor } from "./project-part-fields.js";
import { revisionLetter } from "./project-presentation.js";
import { requestResult } from "./request-result.js";
import { node } from "./workshop-ui.js";

const library = "/api/project-engine/library";
const action = "ui-button ui-button--small";

// Names are not unique in Parts. Never pick the first hit, revive an archive
// or attach a master to a similarly named physical part or project copy.
function findPart(rows, names) {
  const matches = rows.filter((row) =>
    names.some((name) => row.name?.toLowerCase() === name.toLowerCase()),
  );
  if (!matches.length) return null;
  const [row] = matches;
  if (
    matches.length !== 1 ||
    !names.includes(row.name) ||
    row.kind !== "code" ||
    !row.standalone ||
    row.archived ||
    row.detached ||
    !row.partId
  )
    throw Error("Check the matching item in Parts before saving a master.");
  return row;
}

function inspect(state, identity, spec) {
  const row = findPart(state.libraryItems, spec.names);
  if (
    !row ||
    row.itemId !== identity.itemId ||
    row.projectId !== identity.projectId ||
    (identity.partId && row.partId !== identity.partId)
  )
    throw Error("Software record changed. Reload this page.");
  const item = state.items.find((entry) => entry.id === row.itemId);
  if (item?.name !== row.name || item.kind !== "code")
    throw Error("Software record changed. Reload this page.");
  const details = detailsFor(item);
  const sources = details.fields.code?.sources || [];
  const matches = [];
  for (const [index, source] of sources.entries()) {
    if (source.role !== "Source" || !source.fileId) continue;
    const file = state.files.find((entry) => entry.id === source.fileId);
    const match = /^([a-zA-Z ]+)_(\d+(?:\.\d+)+)_Source\.zip$/.exec(file?.name);
    if (match && spec.names.includes(match[1]))
      matches.push({ index, file, version: match[2] });
  }
  const [master] = matches;
  const current =
    master?.file.name === spec.filename && master.file.sha256 === spec.sha256;
  if (
    matches.length > 1 ||
    (master &&
      !current &&
      (master.version.localeCompare(spec.version, "en", { numeric: true }) >=
        0 ||
        sources[master.index].name !== master.file.name))
  )
    throw Error("Check the existing master in Parts before replacing it.");
  return { row, details, sources, master, current };
}

async function verifiedZip(file, spec) {
  if (file.name !== spec.filename || !file.size || file.size > 20 * 1024 * 1024)
    throw Error("Choose " + spec.filename + " (up to 20 MB).");
  const bytes = await file.arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hex = Array.from(hash, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  if (hex !== spec.sha256)
    throw Error(
      "This ZIP does not match the current version. Choose the original " +
        spec.filename +
        ".",
    );
  // Upload exactly the bytes checked above, even if the disk file changes.
  return new File([bytes], file.name, { type: "application/zip" });
}

async function saveMaster(spec, before, file) {
  const zip = await verifiedZip(file, spec);
  // The creation API checks duplicate names but doesn't know past names.
  // Recheck them after the file picker, allowing a lost creation reply to replay.
  if (!before && spec.names.length > 1) {
    const directory = await requestResult(library, { cache: "no-store" });
    const match = findPart(directory.items, spec.names);
    if (match && match.name !== spec.names[0])
      throw Error("Software record changed. Reload this page.");
  }
  const identity =
    before?.row ||
    (await requestResult(library, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        // Replaying after a lost reply must return the original item.
        operationId: spec.creationId,
        expectedRevision: null,
        assignNumber: true,
        details: {
          name: spec.names[0],
          kind: "code",
          fields: { code: { target: "Windows x64" } },
        },
      }),
    }));
  const client = createProjectClient();
  const { projectId, itemId } = identity;
  const state = await client.load(projectId);
  const record = inspect(state, identity, spec);
  if (record.current) return record;
  const { row, details, sources, master } = record;
  if (before?.master?.file.id !== master?.file.id)
    throw Error("The master changed. Reload before saving.");
  if (!master && sources.length >= maxCodeSources)
    throw Error("Review the software file limit in Parts before uploading.");

  // An interrupted save may already have admitted the exact immutable ZIP.
  // Reuse it and only change the current source pointer. A release stays manual.
  const saved = state.files.find(
    (entry) =>
      entry.state === "ready" &&
      entry.name === zip.name &&
      entry.sha256 === spec.sha256,
  );
  const { fileId, revision } = saved
    ? { fileId: saved.id, revision: state.project.revision }
    : await client.upload(projectId, zip);
  sources[master?.index ?? sources.length] = {
    name: zip.name,
    role: "Source",
    fileId,
  };
  details.fields.code = { ...details.fields.code, sources };
  await client.write(
    projectId,
    "/items/" + itemId,
    "PATCH",
    {
      occurrenceId: row.occurrenceId,
      details,
    },
    revision,
  );
  const result = inspect(await client.load(projectId), row, spec);
  if (!result.current)
    throw Error("Could not verify the saved master. Reload to check.");
  client.acknowledge(projectId);
  return result;
}

function render(container, spec, record) {
  container.replaceChildren();
  container.hidden = false;
  if (record?.current) {
    const link = node("a", "Download master", action);
    link.href =
      "/api/project-engine/projects/" +
      record.row.projectId +
      "/files/" +
      record.master.file.id;
    link.download = spec.filename;
    container.append(link);
  } else {
    const input = node("input");
    input.type = "file";
    input.accept = ".zip";
    input.hidden = true;
    input.setAttribute("aria-label", spec.filename);
    const save = node("button", "Save private master", action);
    save.type = "button";
    save.title = "Choose " + spec.filename + " to save to the working draft.";
    const status = node("span");
    status.setAttribute("role", "status");
    save.onclick = () => input.click();
    input.onchange = async () => {
      const file = input.files[0];
      if (!file || save.disabled) return;
      input.value = "";
      save.disabled = true;
      status.textContent = "Saving…";
      try {
        render(container, spec, await saveMaster(spec, record, file));
      } catch (error) {
        status.textContent = error.message;
        save.disabled = false;
      }
    };
    container.append(save, input, status);
  }
  if (record) {
    const row = record.row;
    const part = node(
      "a",
      row.part_number + " · Draft " + revisionLetter(row.revision_level),
    );
    part.href = partHref(row);
    part.title = "Open software files and revision history";
    container.append(" ", part);
  }
}

export async function initSoftwareMasters() {
  const projects = new Map();
  const directory = requestResult(library, { cache: "no-store" });
  await Promise.all(
    Array.from(
      document.querySelectorAll("[data-master-for]"),
      async (container) => {
        const { masterFor: name, version, sha256 } = container.dataset;
        const spec = {
          // The packaged app has changed names. Keep the original part ID and
          // replace its source in place, even if the part was renamed separately.
          names:
            name === "SimpleSnip"
              ? [
                  "Simple Snip",
                  "SimpleSnip",
                  "SnippingSchmidt",
                  "SchmidtSnippinGoodTime",
                ]
              : [name],
          version,
          sha256,
          creationId: crypto.randomUUID(),
          filename: name + "_" + version + "_Source.zip",
        };
        try {
          const row = findPart((await directory).items, spec.names);
          if (row && !projects.has(row.projectId))
            projects.set(
              row.projectId,
              createProjectClient().load(row.projectId),
            );
          render(
            container,
            spec,
            row && inspect(await projects.get(row.projectId), row, spec),
          );
        } catch (error) {
          if (error.status === 401 || error.status === 403) return;
          container.hidden = false;
          container.textContent = error.message;
        }
      },
    ),
  );
}
