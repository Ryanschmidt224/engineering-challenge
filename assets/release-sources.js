// Live links and local shortcuts identify a source, never immutable content.
// The project revision guards source order, including legacy software rows
// without stable IDs. Return labels only, never a Dropbox key or local path.
export const releaseCopyType = "application/vnd.buildingschmidt.release-copy";
export const releaseFileLimit = 20;

function folder(link) {
  return (
    link.kind === "folder" ||
    /^https:\/\/(?:www\.)?dropbox\.com\/(?:scl\/fo|sh)\//i.test(link.url || "")
  );
}

function sourceMode(row) {
  return row.localPath ? (row.url ? "link and shortcut" : "shortcut") : "link";
}

export function documentSource(op, group, detail) {
  return (
    "document:" +
    op.id +
    ":" +
    (op === group ? "main" : group.id) +
    ":" +
    detail.id
  );
}

export function releaseSources(item) {
  const fields = item.fields || {};
  const sources = (fields.cad_links || []).map((link) => ({
    source: "cad:" + link.id,
    kind: "CAD",
    name: link.name,
    folder: folder(link),
    mode: sourceMode(link),
  }));
  for (const [index, row] of (fields.code?.sources || []).entries()) {
    if (!row.fileId)
      sources.push({
        source: "code:" + index,
        kind: "Software",
        name: row.name,
        folder: folder(row),
        mode: sourceMode(row),
      });
  }
  for (const op of fields.manufacturing?.operations || []) {
    for (const group of [op, ...(op.setups || [])]) {
      for (const detail of group.details) {
        if (detail.kind !== "document") continue;
        sources.push({
          source: documentSource(op, group, detail),
          mode: "link",
          kind: "Manufacturing document",
          name: [
            op.title,
            group !== op && group.title,
            detail.name || "Document",
          ]
            .filter(Boolean)
            .join(" · "),
          folder: folder({ url: detail.value }),
        });
      }
    }
  }
  return sources;
}

export function checkReleaseFile(name, size, row = null) {
  if (
    typeof name !== "string" ||
    !name.trim() ||
    name.length > 240 ||
    /[\x00-\x1f\x7f\\/]/.test(name)
  )
    throw Error(
      "Choose a release file with a valid name of at most 240 characters.",
    );
  if (
    size !== undefined &&
    (!Number.isSafeInteger(size) || size < 1 || size > 20 * 1024 * 1024)
  )
    throw Error("Each release file must contain data and be at most 20 MB.");
  if (/\.(?:lnk|url|webloc|inetloc|website)$/i.test(name.trim()))
    throw Error(
      "Upload the original file or a ZIP archive instead of a shortcut.",
    );
  if (row?.folder && !/\.zip$/i.test(name))
    throw Error("Upload a ZIP archive of the folder for " + row.name + ".");
}
