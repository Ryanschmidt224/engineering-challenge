import { catalogView, catalogPhoto } from "./catalog-view.js";
import { catalogOnly } from "./item-directory.js";
import { projectPhotoUrl } from "./project-photo-urls.js";
import { revisionLetter } from "./project-presentation.js";
import { node } from "./workshop-ui.js";

const key = "bs-parts-layout";
export function partsView(list, render, onLayout) {
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(key));
  } catch {}
  const panel = list.parentElement;
  const view = catalogView({
    label: "Parts view",
    storageKey: "bs-parts-view",
    groupLabel: "Group by type",
    previewLabel: "Part preview",
    list,
    saved,
    render,
    remember() {
      onLayout();
      try {
        localStorage.setItem(key, JSON.stringify(view.settings()));
      } catch {}
    },
  });
  panel.querySelector("#items-empty").before(view.shell);
  panel.querySelector(".ui-directory-toolbar").append(view.controls);
  return view;
}

export function itemPhoto(item, preview = false) {
  const size = preview ? "preview" : "thumb";
  const src = item.coverFileId
    ? projectPhotoUrl(item.projectId, item.coverFileId, size)
    : item.coverAttachmentId &&
      "/api/workshop/file?id=" +
        encodeURIComponent(item.coverAttachmentId) +
        "&size=" +
        size;
  return catalogPhoto(item.name, src, preview, "No part photo");
}

export function partPreview(row, ctx) {
  const { item } = row,
    product = catalogOnly(item);
  const details = node("div", "", "project-preview-details"),
    meta = node("dl"),
    open = node(
      "a",
      product ? "Open Workshop product" : "Open part",
      "ui-button ui-button--primary",
    );
  open.href = ctx.href(item);
  const identifier = product ? item.mpn && "MPN " + item.mpn : row.number;
  const heading = node("h2");
  const link = node("a", row.name, "project-catalog-link");
  link.href = open.href;
  link.setAttribute(
    "aria-label",
    "Open previewed " + (product ? "product " : "part ") + row.name,
  );
  heading.append(link);
  details.append(
    heading,
    node("div", [identifier, row.type].filter(Boolean).join(" · "), "muted"),
  );
  function field(label, value) {
    if (value) meta.append(node("dt", label), node("dd", value));
  }
  if (item.short_name !== row.name)
    field(product ? "Family" : "Generic name", item.short_name);
  field("Latest rev", row.revisionLabel);
  if (item.release) field("Released", revisionLetter(item.release.level));
  field("Manufacturer", row.manufacturer);
  if (!product) field("MPN", row.mpn);
  if (ctx.features.team) {
    field("Engineering owner", row.owner || "Unassigned");
    field("Manufacturing owner", row.mfg || "Unassigned");
  }
  if (ctx.features.inventory && !["code", "document"].includes(item.kind)) {
    field("On hand", row.quantity);
    field("Available", row.availableLabel);
    field("Bin", row.bin);
  }
  field("Where used", row.where);
  details.append(meta, open);
  return [itemPhoto(item, true), details];
}
