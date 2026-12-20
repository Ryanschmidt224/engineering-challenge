import { localCadPath } from "./cad-local.js";
// The saved link keeps its share key. Select download behavior only when opening it.
export function sharedDropboxUrl(value) {
  let url;
  try {
    if (
      typeof value !== "string" ||
      value.length > 4096 ||
      /[\x00-\x20\x7f]/.test(value.trim())
    )
      throw Error();
    url = new URL(value.trim());
  } catch {
    throw Error("Paste a shared HTTPS link copied from Dropbox.");
  }
  if (
    url.protocol !== "https:" ||
    !["dropbox.com", "www.dropbox.com"].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.port ||
    !/^\/(scl\/(fi|fo)|s|sh)\/[^/]+/.test(url.pathname)
  )
    throw Error("Paste a shared HTTPS link copied from Dropbox.");
  return url;
}

export function dropboxDownloadUrl(value) {
  const url = sharedDropboxUrl(value);
  url.searchParams.delete("raw");
  url.searchParams.set("dl", "1");
  return url.href;
}

// Shared browser/server rules. Links never fetch, copy or grant access to CAD.
export function normalizeCadLinks(value = []) {
  if (!Array.isArray(value) || value.length > 20)
    throw Error("Use at most 20 CAD links.");
  const ids = new Set();
  return value.map((link) => {
    if (
      !link ||
      typeof link !== "object" ||
      Array.isArray(link) ||
      Object.keys(link).some(
        (key) =>
          ![
            "id",
            "description",
            "revision",
            "name",
            "kind",
            "url",
            "localPath",
            "dropboxName",
            "partNumber",
            "fileType",
            "manual",
            "checkedAt",
          ].includes(key),
      )
    )
      throw Error("Invalid CAD link.");
    if (
      typeof link.id !== "string" ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
        link.id,
      ) ||
      ids.has(link.id)
    )
      throw Error("Use unique CAD link IDs.");
    ids.add(link.id);
    if (
      typeof link.name !== "string" ||
      !link.name.trim() ||
      link.name.length > 240 ||
      /[\x00-\x1f\x7f]/.test(link.name)
    )
      throw Error("Enter a CAD link name of at most 240 characters.");
    if (!["file", "folder"].includes(link.kind))
      throw Error("Choose File or Folder.");
    const localPath =
      link.localPath === undefined
        ? undefined
        : localCadPath(link.localPath, link.kind);
    if (!localPath || link.url !== "") {
      const url = sharedDropboxUrl(link.url);
      if (
        (url.pathname.startsWith("/scl/fi/") && link.kind !== "file") ||
        (url.pathname.startsWith("/scl/fo/") && link.kind !== "folder")
      )
        throw Error(
          "Choose the type matching this Dropbox file or folder link.",
        );
    }
    if (link.manual !== undefined && typeof link.manual !== "boolean")
      throw Error("Invalid CAD details mode.");
    if (
      link.dropboxName !== undefined &&
      (typeof link.dropboxName !== "string" ||
        link.dropboxName.length > 1024 ||
        /[\x00-\x1f\x7f]/.test(link.dropboxName))
    )
      throw Error("Invalid Dropbox name.");
    for (const key of [
      "partNumber",
      "fileType",
      "checkedAt",
      "description",
      "revision",
    ])
      if (
        link[key] !== undefined &&
        (typeof link[key] !== "string" ||
          link[key].length > 120 ||
          /[\x00-\x1f\x7f]/.test(link[key]))
      )
        throw Error("Invalid CAD details.");
    return {
      ...Object.fromEntries(
        [
          "dropboxName",
          "partNumber",
          "fileType",
          "manual",
          "checkedAt",
          "description",
          "revision",
        ]
          .filter((key) => link[key] !== undefined)
          .map((key) => [key, link[key]]),
      ),
      ...(localPath ? { localPath } : {}),
      id: link.id,
      name: link.name.trim(),
      kind: link.kind,
      url: link.url.trim(),
    };
  });
}
export const cadLinkSummary = (links) =>
  normalizeCadLinks(links)
    .map(
      (l) =>
        l.name +
        " (" +
        l.kind +
        "): " +
        l.url +
        [
          l.description,
          l.revision && "Rev " + l.revision,
          l.localPath,
          l.dropboxName,
          l.partNumber,
          l.fileType,
          l.manual ? "Manual details" : "",
        ]
          .filter(Boolean)
          .map((value) => " · " + value)
          .join(""),
    )
    .join("\n");
// Known CAD exchange/native formats. Existing stored files remain readable.
export const isCadFileName = (name) =>
  /\.(step|stp|stl|iges|igs|sldprt|sldasm|slddrw|f3d|f3z|ipt|iam|idw|dwg|dxf|3mf|obj|x_t|x_b|prt|asm|catpart|catproduct|fcstd|blend)$/i.test(
    String(name).trim(),
  );
export function requireNonCadUpload(name) {
  if (isCadFileName(name))
    throw Error("Keep CAD files in Dropbox and add a link in CAD files.");
}

export function requirePdfDrawing(name, type = "") {
  if (
    !/\.pdf$/i.test(name) ||
    !["", "application/pdf", "application/octet-stream"].includes(
      type.toLowerCase(),
    )
  )
    throw Error("Choose a PDF drawing (.pdf).");
}

// Check both ends before uploading and again against the stored object.
// This catches renamed files and incomplete exports without parsing a PDF.
export function requirePdfBytes(header, trailer) {
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  if (
    !/^%PDF-[12]\.\d[\r\n]/.test(decoder.decode(header)) ||
    !/%%EOF[\x00\t\n\f\r ]*$/.test(decoder.decode(trailer))
  )
    throw Error(
      "The drawing must be a complete PDF. Export it again and retry.",
    );
}

// Filename inference is deliberately distinct from reading SolidWorks properties.
export function cadDetails(url, filename = null, kind = null) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { kind: "file", dropboxName: "", partNumber: "", fileType: "" };
  }
  kind ||= /^\/(scl\/fo|sh)\//.test(parsed.pathname) ? "folder" : "file";
  if (filename === null) {
    const segments = parsed.pathname.split("/").filter(Boolean);
    const offset = segments[0] === "scl" ? 3 : 2;
    try {
      filename =
        segments.length > offset ? decodeURIComponent(segments.at(-1)) : "";
    } catch {
      filename = "";
    }
  }
  const extension =
    kind === "file"
      ? filename.match(/\.([a-z0-9_]{1,12})$/i)?.[1]?.toUpperCase() || ""
      : "";
  const stem = extension ? filename.slice(0, -extension.length - 1) : filename;
  const candidate = stem.split(/\s+-\s+|\s/)[0] || "";
  // Do not invent an identifier from an ordinary descriptive filename.
  const partNumber =
    /^[a-z0-9][a-z0-9_.-]*$/i.test(candidate) && /[0-9]/.test(candidate)
      ? candidate
      : "";
  return {
    kind,
    dropboxName: filename,
    partNumber,
    fileType: kind === "folder" ? "Folder" : extension,
  };
}
export function applyCadDetails(link, detected, { useDetected = false } = {}) {
  const keepKnown =
    detected.source === "link" && !!link.dropboxName && !useDetected;
  return {
    ...link,
    kind: detected.kind,
    // A live rename wins. URL inference must not replace an already known name.
    ...((!link.dropboxName || detected.source === "dropbox") &&
    detected.dropboxName
      ? { dropboxName: detected.dropboxName }
      : {}),
    ...(!link.manual && !keepKnown
      ? { partNumber: detected.partNumber, fileType: detected.fileType }
      : {}),
  };
}

export function cadFileTypeLabel(link) {
  if (link.kind === "folder") return "Folder";
  const type = (link.fileType || "").toUpperCase();
  const names = {
    MCAM: "Mastercam",
    SLDPRT: "SolidWorks part",
    SLDASM: "SolidWorks assembly",
    SLDDRW: "SolidWorks drawing",
    PDF: "PDF document",
    STEP: "STEP model",
    STP: "STEP model",
    STL: "STL mesh",
    DXF: "DXF drawing",
    DWG: "DWG drawing",
  };
  return names[type]
    ? names[type] + " (." + type.toLowerCase() + ")"
    : type
      ? type + " file"
      : "Not detected";
}

export function localCadDetails(link) {
  const filename = (link.localPath || "").split(/[\\/]/).at(-1);
  return cadDetails("https://www.dropbox.com/", filename, link.kind);
}
