import { node, field } from "./workshop-ui.js";
import { cadRequest, softwareRequest, softwareLocalMode } from "./cad-local.js";

function shortcut(text, href) {
  const a = node("a", text, "ui-button");
  a.href = href;
  return a;
}

function isWindows() {
  return (
    /windows/i.test(navigator.userAgent) || /^Win/i.test(navigator.platform)
  );
}
export function localAccess(link, { software = false } = {}) {
  const request = software ? softwareRequest : cadRequest;
  const row = node("div", "", "cad-local-actions");
  const windows = isWindows();
  if (windows) {
    const mode =
      software && link.kind === "file"
        ? softwareLocalMode(link.localPath)
        : "open";
    const open = shortcut(
      mode === "edit"
        ? "Open in editor"
        : mode === "show"
          ? "Open folder"
          : "Open locally",
      request(link),
    );
    open.title = link.localPath;
    row.append(open);
    if (link.kind === "file" && mode !== "show") {
      const show = shortcut("Open folder", request(link, true));
      show.title = "Open the containing folder in Windows Explorer";
      row.append(show);
    }
  } else if (!link.url)
    row.append(node("span", "Requires Windows Dropbox helper", "muted"));
  if (windows || !link.url) row.append(node("span", link.localPath, "muted"));
  return row;
}

export function localEditor(draft, onChange, { software = false } = {}) {
  const area = node("div", "", "cad-local-editor");
  const path = field(
    "Local path",
    draft.localPath || "",
    (value) => {
      if (value) draft.localPath = value;
      else delete draft.localPath;
      onChange();
    },
    {
      placeholder: software
        ? "Software/Project/main.cpp"
        : "Engineering/Part.SLDPRT",
    },
  );
  const input = path.querySelector("input");
  input.autocomplete = "off";
  const kind = field(
    "Local item",
    draft.kind,
    (value) => {
      draft.kind = value;
      onChange();
    },
    {
      options: [
        { label: "File", value: "file" },
        { label: "Folder", value: "folder" },
      ],
    },
  );
  const select = kind.querySelector("select");
  const choose = shortcut("Choose file", "buildingschmidt://pick/file");
  const setup = node("a", "Windows setup");
  setup.href = "/website-settings.html#dropbox";
  setup.target = "_blank";
  setup.rel = "noopener";
  const tools = node("div", "", "cad-local-actions");
  if (isWindows()) tools.append(choose);
  tools.append(setup);
  const hint = node(
    "p",
    isWindows()
      ? "The helper copies a path. Paste it above with Ctrl+V. Only the path inside Dropbox is saved."
      : "Enter a path relative to your synced Dropbox folder.",
    "muted",
  );
  const sync = () => {
    select.value = draft.kind;
    kind.hidden = !software && !!draft.url;
    select.disabled = kind.hidden;
    choose.textContent =
      draft.kind === "folder" ? "Choose folder" : "Choose file";
    choose.href =
      "buildingschmidt://pick/" +
      (software && draft.kind === "file" ? "software" : draft.kind);
  };
  choose.addEventListener("click", () => {
    input.focus();
    input.select();
  });
  area.append(kind, path, tools, hint);
  sync();
  return { area, sync };
}

export function initCadHelperSettings(anchor) {
  const panel = window.BSUI.section({
    title: "Dropbox on this PC",
    role: "dropbox",
  });
  panel.root.id = "dropbox";
  const download = shortcut(
    "Download Windows helper",
    "/assets/BuildingSchmidtCAD-1.1.zip",
  );
  download.download = "BuildingSchmidtCAD-1.1.zip";
  panel.body.append(
    node(
      "p",
      "Extract the ZIP and run BuildingSchmidtCAD.exe. Choose the synced Dropbox folder on this PC. Use the matching folder on each Windows computer.",
      "muted",
    ),
    download,
    shortcut("Change Dropbox folder", "buildingschmidt://setup/"),
    node(
      "p",
      "In CAD files or Software files, add or edit a link or shortcut. Choose a file or folder, paste the copied path into Local path and save. Keep the Dropbox link for web and phone access. Run the installer again to update or remove the helper. Software file shortcuts require helper 1.1; your existing Dropbox folder is reused.",
      "muted",
    ),
  );
  anchor.before(panel.root);
  function locate() {
    if (location.hash !== "#dropbox") return;
    panel.root.open = true;
    requestAnimationFrame(() => panel.root.scrollIntoView({ block: "center" }));
  }
  window.addEventListener("hashchange", locate);
  locate();
}
