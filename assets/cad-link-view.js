import { node } from "./workshop-ui.js?v=workshop-values-20261128";
import { normalizeCadLinks } from "./cad-link-model.js?v=cad-details-20261128";
export function cadLinkRows(links) {
  const root = node("div");
  for (const link of normalizeCadLinks(links)) {
    const row = window.BSUI.fieldRow(
      link.kind === "folder" ? "Dropbox folder" : "Dropbox file",
      "",
    ).root;
    const value = row.lastElementChild,
      anchor = node("a", link.name);
    anchor.href = link.url;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.title = "Open in Dropbox";
    value.append(anchor);
    const description = [
      link.partNumber && "Dropbox part: " + link.partNumber,
      link.fileType,
    ]
      .filter(Boolean)
      .join(" · ");
    if (description) value.append(node("small", description, "muted"));
    root.append(row);
  }
  return root;
}
