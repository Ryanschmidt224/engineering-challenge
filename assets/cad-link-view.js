import { node } from "./workshop-ui.js";
import { normalizeCadLinks, cadFileTypeLabel } from "./cad-link-model.js";
export function cadLinkRows(links) {
  const root = node("div", "", "cad-link-list");
  for (const link of normalizeCadLinks(links)) {
    const entry = node("article", "", "cad-link-entry"),
      details = node("div", "", "cad-link-details"),
      anchor = node("a", link.dropboxName || link.name);
    anchor.href = link.url;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.title = "Open in Dropbox";
    details.append(
      window.BSUI.fieldRow("Dropbox name", anchor).root,
      window.BSUI.fieldRow("File type", cadFileTypeLabel(link)).root,
    );
    entry.append(details);
    root.append(entry);
  }
  return root;
}
