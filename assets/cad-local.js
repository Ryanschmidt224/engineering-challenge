// Never include a web URL, user profile or drive letter in a helper request.
const extensions = new Set(
  "sldprt sldasm slddrw step stp stl iges igs dwg dxf pdf x_t x_b prt asm ipt iam idw catpart catproduct fcstd f3d f3z 3mf obj sat parasolid mcam mcamx mcx mcx-5 mcx-6 mcx-7 mcx-8 mcx-9".split(
    " ",
  ),
);
export function localDropboxPath(value) {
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
  return pieces.join("/");
}

export function localCadPath(value, kind) {
  const relative = localDropboxPath(value);
  const name = relative.split("/").at(-1),
    dot = name.lastIndexOf(".");
  if (
    kind !== "folder" &&
    (dot < 1 || !extensions.has(name.slice(dot + 1).toLowerCase()))
  )
    throw Error(
      "Select a supported CAD, Mastercam or PDF file, or choose Folder.",
    );
  return relative;
}

function localRequest(relative, action) {
  const token = btoa(String.fromCharCode(...new TextEncoder().encode(relative)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  return "buildingschmidt://" + action + "/" + token;
}

export function cadRequest(link, reveal = false) {
  const relative = localCadPath(link.localPath, link.kind);
  const action = link.kind === "folder" ? "folder" : reveal ? "show" : "open";
  return localRequest(relative, action);
}

// Software project files open in their associated app; text/source files use
// a fixed editor. Anything else can be located without executing it.
const projects = new Set(
  "sln slnx csproj vcxproj fsproj vbproj code-workspace ino pdf zip".split(" "),
);
const textFiles = new Set(
  "c cpp cc cxx h hpp hxx py js jsx ts tsx json jsonc yaml yml toml ini cfg conf txt md csv xml html htm css scss sql rs go cs fs vb java kt swift sh bash ps1 bat cmd rb php lua pl r asm s log cmake makefile gitignore env".split(
    " ",
  ),
);
export function softwareLocalMode(path) {
  const name = localDropboxPath(path).split("/").at(-1).toLowerCase();
  const extension = name.includes(".") ? name.split(".").at(-1) : name;
  return name.lastIndexOf(".") > 0 && projects.has(extension)
    ? "open"
    : textFiles.has(extension)
      ? "edit"
      : "show";
}
export function softwareRequest(link, reveal = false) {
  const relative = localDropboxPath(link.localPath);
  if (!["file", "folder"].includes(link.kind))
    throw Error("Choose File or Folder.");
  return localRequest(
    relative,
    link.kind === "folder"
      ? "folder"
      : "software-" + (reveal ? "show" : softwareLocalMode(relative)),
  );
}
