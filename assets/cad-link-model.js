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
            "name",
            "kind",
            "url",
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
    let url;
    try {
      if (
        typeof link.url !== "string" ||
        link.url.length > 4096 ||
        /[\x00-\x20\x7f]/.test(link.url.trim())
      )
        throw Error();
      url = new URL(link.url.trim());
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
    if (
      (url.pathname.startsWith("/scl/fi/") && link.kind !== "file") ||
      (url.pathname.startsWith("/scl/fo/") && link.kind !== "folder")
    )
      throw Error("Choose the type matching this Dropbox file or folder link.");
    if (link.manual !== undefined && typeof link.manual !== "boolean")
      throw Error("Invalid CAD details mode.");
    for (const key of ["partNumber", "fileType", "checkedAt"])
      if (
        link[key] !== undefined &&
        (typeof link[key] !== "string" ||
          link[key].length > 120 ||
          /[\x00-\x1f\x7f]/.test(link[key]))
      )
        throw Error("Invalid CAD details.");
    return {
      ...Object.fromEntries(
        ["partNumber", "fileType", "manual", "checkedAt"]
          .filter((key) => link[key] !== undefined)
          .map((key) => [key, link[key]]),
      ),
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
        [l.partNumber, l.fileType, l.manual ? "Manual details" : ""]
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

// Filename inference is deliberately distinct from reading SolidWorks properties.
export function cadDetails(url, filename = null, kind = null) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { kind: "file", partNumber: "", fileType: "" };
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
    partNumber,
    fileType: kind === "folder" ? "Folder" : extension,
  };
}
export function applyCadDetails(link, detected) {
  return {
    ...link,
    kind: detected.kind,
    ...(!link.manual
      ? { partNumber: detected.partNumber, fileType: detected.fileType }
      : {}),
  };
}
