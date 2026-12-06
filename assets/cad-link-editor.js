import { beginActivity } from "./activity-feedback.js";
import { node, field } from "./workshop-ui.js";
import { cadDetails, applyCadDetails } from "./cad-link-model.js";
import { fieldHelp } from "./project-item-fields.js";
import { requestResult } from "./request-result.js";
const button = (...args) => window.BSUI.button(...args);
export function cadLinkEditor(root, draft, name) {
  root.classList.add("cad-link-editor");
  const project = field("Project Name", name, () => {});
  project.lastElementChild.readOnly = true;
  const divider = node("hr"),
    details = node("div"),
    status = node("p", "", "muted");
  status.setAttribute("role", "status");
  let generation = 0,
    timer;
  const paint = () => {
    details.replaceChildren();
    const type = field(
      "File type",
      draft.fileType || "",
      (value) => (draft.fileType = value.trim().toUpperCase()),
      { placeholder: "Not detected" },
    );
    type.lastElementChild.readOnly = !draft.manual;
    type.lastElementChild.maxLength = 120;
    const toggle = button(
      draft.manual ? "Use detected details" : "Manually edit details",
      () => {
        draft.manual = !draft.manual;
        if (!draft.manual) {
          Object.assign(
            draft,
            applyCadDetails(draft, detected, { useDetected: true }),
          );
        }
        paint();
      },
      { variant: "secondary" },
    );
    const filename = field("Dropbox name", draft.dropboxName || "", () => {}, {
      placeholder: "Not detected",
    });
    filename.lastElementChild.readOnly = true;
    details.append(filename, type, toggle);
    if (draft.manual)
      details.append(node("p", "Your edits are kept during refresh.", "muted"));
  };
  let detected = cadDetails(draft.url);
  if (draft.partNumber === undefined)
    Object.assign(draft, applyCadDetails(draft, detected));
  const refresh = async () => {
    const version = ++generation,
      url = draft.url;
    if (!url) {
      status.textContent = "Paste a Dropbox link to detect details.";
      return;
    }
    status.textContent = "";
    const finishActivity = beginActivity(root, "Checking Dropbox…");
    try {
      const result = await requestResult("/api/project-engine/cad-metadata", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url }),
      });
      if (version !== generation || draft.url !== url || !root.isConnected)
        return;
      detected = result;
      Object.assign(draft, applyCadDetails(draft, result), {
        checkedAt: result.checkedAt,
      });
      status.textContent =
        result.source === "dropbox"
          ? "Last checked " + new Date(result.checkedAt).toLocaleString()
          : result.message;
      paint();
    } catch (error) {
      if (version === generation && root.isConnected)
        status.textContent = error.message;
    } finally {
      finishActivity();
    }
  };
  const url = field(
    "Dropbox link",
    draft.url,
    (value) => {
      draft.url = value.trim();
      delete draft.dropboxName;
      generation++;
      clearTimeout(timer);
      detected = cadDetails(draft.url);
      Object.assign(draft, applyCadDetails(draft, detected), { checkedAt: "" });
      paint();
      timer = setTimeout(refresh, 500);
    },
    {
      type: "url",
      required: true,
      placeholder: "Paste the link copied from Dropbox",
    },
  );
  fieldHelp(
    url,
    "Dropbox link",
    "In Dropbox, find the CAD file or folder and choose Share → Copy link. Paste the copied link here, then click Save link. Access follows the link’s sharing settings in Dropbox.",
  );
  root.append(
    project,
    divider,
    url,
    details,
    status,
    button("Refresh", refresh, { variant: "secondary" }),
  );
  paint();
  root.closest("form")?.addEventListener(
    "submit",
    () => {
      generation++;
      clearTimeout(timer);
    },
    { capture: true },
  );
  // Dialog mounts synchronously after the editor is built.
  queueMicrotask(() => {
    if (root.isConnected) void refresh();
  });
}
