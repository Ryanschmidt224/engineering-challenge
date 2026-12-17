// Never include a web URL, user profile or drive letter in a helper request.
const extensions = new Set(
  "sldprt sldasm slddrw step stp stl iges igs dwg dxf pdf x_t x_b prt asm ipt iam idw catpart catproduct fcstd f3d f3z 3mf obj sat parasolid mcam mcamx mcx mcx-5 mcx-6 mcx-7 mcx-8 mcx-9".split(
    " ",
  ),
);
export function localCadPath(value, kind) {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 480 ||
    value !== value.trim() ||
    /[\x00-\x1f\x7f<>:"|?*\u202a-\u202e\u2066-\u2069]|[\ud800-\udfff]/u.test(
      value,
    )
  )
    throw Error(
      "Enter a path relative to your Dropbox folder, without a drive letter.",
    );
  const pieces = value.replaceAll("\\", "/").split("/");
  if (
    pieces.some(
      (p) =>
        !p ||
        p.length > 255 ||
        /[. ]$/.test(p) ||
        /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i.test(
          p,
        ),
    )
  )
    throw Error(
      "Choose a file or folder inside Dropbox. Check the local path.",
    );
  const name = pieces.at(-1),
    dot = name.lastIndexOf(".");
  if (
    kind !== "folder" &&
    (dot < 1 || !extensions.has(name.slice(dot + 1).toLowerCase()))
  )
    throw Error(
      "Select a supported CAD, Mastercam or PDF file, or choose Folder.",
    );
  return pieces.join("/");
}

export function cadRequest(link, reveal = false) {
  const relative = localCadPath(link.localPath, link.kind);
  const action = link.kind === "folder" ? "folder" : reveal ? "show" : "open";
  const token = btoa(String.fromCharCode(...new TextEncoder().encode(relative)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  return "buildingschmidt://" + action + "/" + token;
}
