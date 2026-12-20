import { sharedDropboxUrl } from "./cad-link-model.js";
import { localDropboxPath } from "./cad-local.js";
export const codeSetupFields = [
  ["target", "Target", 180],
  ["toolchain", "Toolchain", 180],
  ["run", "Build & run", 5000],
];
export const codeSourceRoles = [
  "Source",
  "Dependencies",
  "Documentation",
  "Build output",
];
export const maxCodeSources = 20;

function codeText(value, max, label) {
  if (typeof value !== "string" || value.length > max || value.includes("\0"))
    throw Error(label + " must be text of at most " + max + " characters.");
  return value.trim();
}

export function normalizeCodeDetails(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Invalid software details.");
  const details = {};
  for (const [key, label, max] of codeSetupFields) {
    const text = codeText(value[key] ?? "", max, label);
    if (text) details[key] = text;
  }
  const sources = value.sources ?? [];
  if (!Array.isArray(sources) || sources.length > maxCodeSources)
    throw Error("Use at most " + maxCodeSources + " software files and links.");
  if (sources.length)
    details.sources = sources.map((source) => {
      if (!source || typeof source !== "object" || Array.isArray(source))
        throw Error("Invalid software source.");
      const name = codeText(source.name, 240, "Source name");
      if (!name || !codeSourceRoles.includes(source.role))
        throw Error("Enter a source name and choose its role.");
      const row = { name, role: source.role };
      if (source.fileId != null && source.fileId !== "") {
        if (
          typeof source.fileId !== "string" ||
          !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(
            source.fileId,
          ) ||
          source.url ||
          source.localPath
        )
          throw Error("Choose an uploaded file or a shortcut/link.");
        row.fileId = source.fileId;
      } else {
        if (source.localPath !== undefined) {
          if (!["file", "folder"].includes(source.kind))
            throw Error("Choose File or Folder.");
          row.localPath = localDropboxPath(source.localPath);
          row.kind = source.kind;
        }
        if (source.url) {
          let url;
          try {
            url = new URL(codeText(source.url, 2048, "Source link"));
          } catch {}
          if (
            !url ||
            !["http:", "https:"].includes(url.protocol) ||
            url.username ||
            url.password ||
            url.href.length > 2048
          )
            throw Error("Enter an HTTP or HTTPS source link.");
          row.url = url.href;
        }
        if (!row.url && !row.localPath)
          throw Error("Choose an uploaded file, web link or Dropbox shortcut.");
      }
      return row;
    });
  return details;
}

export function codeSourceFileIds(details) {
  return [
    ...new Set(
      (details?.sources || []).map(({ fileId }) => fileId).filter(Boolean),
    ),
  ];
}

// Older snapshots may contain a web URL and shortcut together. Allow an
// existing destination to survive unrelated edits, once per saved row.
// A new or changed destination must use one supported method.
export function checkSoftwareSources(details, previous) {
  const existing = [...(previous?.sources || [])];
  for (const row of details?.sources || []) {
    const match = existing.findIndex(
      (saved) =>
        saved.fileId === row.fileId &&
        saved.localPath === row.localPath &&
        saved.kind === row.kind &&
        saved.url === row.url,
    );
    if (match >= 0) {
      existing.splice(match, 1);
      continue;
    }
    if (row.url && row.localPath)
      throw Error("Choose either a Dropbox download or an internal shortcut.");
    if (row.url) sharedDropboxUrl(row.url);
  }
}
