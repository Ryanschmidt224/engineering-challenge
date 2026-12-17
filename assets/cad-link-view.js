import { localAccess } from "./cad-helper-ui.js";
import { node } from "./workshop-ui.js";
import { normalizeCadLinks, cadFileTypeLabel } from "./cad-link-model.js";
export function cadLinkAnchor(link) {
  if (!link.url) return node("span", link.localPath.split("/").at(-1));
  const anchor = node("a", link.dropboxName || link.name);
  anchor.href = link.url;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  anchor.title = "Open in Dropbox";
  return anchor;
}

export function cadAccess(link) {
  const name = cadLinkAnchor(link);
  if (!link.localPath) return name;
  const cell = node("div");
  cell.append(name, localAccess(link));
  return cell;
}

export function cadLinkRows(links) {
  const root = node("div", "", "cad-link-list");
  for (const link of normalizeCadLinks(links)) {
    const entry = node("article", "", "cad-link-entry"),
      details = node("div", "", "cad-link-details");
    details.append(
      window.BSUI.fieldRow(
        link.url ? "Dropbox name" : "Local item",
        cadAccess(link),
      ).root,
      window.BSUI.fieldRow("File type", cadFileTypeLabel(link)).root,
    );
    entry.append(details);
    root.append(entry);
  }
  return root;
}
