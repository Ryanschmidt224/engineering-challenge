import { readPreference, savePreference } from "./browser-preferences.js";
import { catalogView, catalogPhoto } from "./catalog-view.js";
import { catalogOnly } from "./item-directory.js";
import { projectPhotoUrl } from "./project-photo-urls.js";
import { revisionLetter } from "./project-presentation.js";
import { node } from "./workshop-ui.js";

const key = "bs-parts-layout";
export function partsView(list, render, onLayout) {
  const saved = readPreference(key);
  const panel = list.parentElement;
  const view = catalogView({
    label: "Parts view",
    detailsOnly: true,
    storageKey: "bs-parts-view",
    groupLabel: "Group by type",
    previewLabel: "Part preview",
    list,
    saved,
    render,
    remember() {
      onLayout();
      savePreference(key, view.settings());
    },
  });
  panel.querySelector("#items-empty").before(view.shell);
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

export function openOrdersLink(row, compact = false) {
  const count = row.openOrders;
  const text = count + (count === 1 ? " open work order" : " open work orders");
  const link = node("a", compact ? String(count) : text);
  link.href =
    "/inventory.html?" +
    new URLSearchParams({ partId: row.item.partId, person: "all" }) +
    "#manufacturing";
  link.setAttribute("aria-label", text + " for " + row.number);
  return link;
}

export function partPreview(row, ctx) {
  const { item } = row,
    product = catalogOnly(item);
  const details = node("div", "", "project-preview-details"),
    meta = node("dl"),
    open = node(
      "a",
      product ? "Open catalog product" : "Open part",
      "ui-button ui-button--primary",
    );
  open.href = item.development?.href || ctx.href(item);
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
  if (item.development) {
    field("Status", item.development.draft ? "Development" : "Released");
    if (item.development.open)
      open.textContent = item.development.draft ? "Edit part" : "Open part";
    field("Development", item.development.space);
    field("Qty per assembly", item.development.qty);
    field("Material", item.development.material);
    field("Instructions", item.development.notes);
    if (item.development.open)
      link.onclick = open.onclick = (e) => {
        e.preventDefault();
        item.development.open();
      };
  }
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
  if (ctx.features.production && row.openOrders !== null) {
    const value = node("dd");
    value.append(row.openOrders ? openOrdersLink(row, true) : "0");
    meta.append(node("dt", "Open work orders"), value);
  }
  if (ctx.views.common(item)) field("Stocking policy", "Common stock");
  field("Where used", row.where);
  details.append(meta, open);
  if (item.development?.prototypeOrder) {
    const order = node("button", "Prototype order", "ui-button");
    order.type = "button";
    order.onclick = item.development.prototypeOrder;
    details.append(order);
  }
  if (ctx.features.production && item.kind === "part" && item.partId) {
    const setup = node("a", "Manufacturing setup", "ui-button");
    setup.href = open.href + "&show=manufacturing";
    details.append(setup);
    if (ctx.features.inventory || ctx.features.team) {
      const settings = node("a", "Release settings", "ui-button");
      settings.href =
        "/inventory.html?setup=" +
        encodeURIComponent(item.partId) +
        "#manufacturing";
      details.append(settings);
    }
  }
  return [itemPhoto(item, true), details];
}
