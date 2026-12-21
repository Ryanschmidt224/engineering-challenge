import { featureVisibility } from "./feature-visibility.js";
import { node } from "./workshop-ui.js";
import { summaryParts } from "./project-summary.js";
import { projectCosts } from "./project-summary-cost.js";
import { money } from "./cost-model.js";
import { projectHomeData } from "./project-home-model.js";
import { projectNumber } from "./project-identity.js";
import { partLabel } from "./project-presentation.js";
import { galleryEntries, photosFor } from "./project-media.js";
import { projectTree } from "./project-tree-model.js";
import { summaryAssembly } from "./project-root-view.js";
import { cadDrawings, drawingRow } from "./project-cad-drawings.js";
import { cadLinkRows } from "./cad-link-view.js";
import { setupBOMColumns } from "./project-bom-columns.js";
import { dataTable } from "./data-table.js";
export const homeCard = (title) => {
  const root = node("section", "", "project-home-card");
  root.append(node("h3", title, "project-home-section-title"));
  return root;
};
export const homeStat = (label, value, note) => {
  const root = node("div", "", "project-home-stat");
  root.append(
    node("span", label, "muted"),
    node("strong", value),
    node("small", note, "muted"),
  );
  return root;
};
function photoGallery(ctx) {
  const state = ctx.client.state,
    root = node("figure", "", "project-home-cover project-photo-gallery");
  let photos = photosFor(state);
  if (!photos.length) {
    const assembly = summaryAssembly(
      projectTree(state.items, state.occurrences),
    );
    if (assembly) photos = photosFor(state, assembly.item.id);
  }
  const entries = galleryEntries(ctx, photos);
  root.bsPhotoGallery = () => entries;
  if (!entries.length) {
    root.append(
      node("p", "No project photo recorded.", "project-home-no-photo muted"),
    );
    return root;
  }
  let index = 0;
  const image = node("img"),
    count = node("span"),
    nav = node("div", "", "project-home-photo-nav");
  image.decoding = "async";
  image.fetchPriority = "high";
  image.title = "Double-click for full size";
  image.tabIndex = 0;
  image.onkeydown = (event) => {
    if (event.key === "Enter") window.BSPhotoViewer.open(image);
  };
  const show = () => {
    image.dataset.photoId = entries[index].id;
    image.src = entries[index].src + "&size=preview";
    image.alt = entries[index].alt;
    count.textContent = index + 1 + " / " + entries.length;
  };
  for (const [label, text, delta] of [
    ["Previous photo", "‹", -1],
    ["Next photo", "›", 1],
  ]) {
    const button = window.BSUI.button(
      text,
      () => {
        index = (index + delta + entries.length) % entries.length;
        show();
      },
      { variant: "secondary" },
    );
    button.setAttribute("aria-label", label);
    button.hidden = entries.length < 2;
    if (delta < 0) nav.append(button, count);
    else nav.append(button);
  }
  show();
  root.append(image, nav);
  return root;
}
export function projectHomeOverview(ctx) {
  const state = ctx.client.state,
    { overview } = projectHomeData(state),
    { bom, tools } = summaryParts(state),
    totals = projectCosts(bom, overview);
  const root = node("div", "", "project-home-overview"),
    hero = node("section", "", "project-home-card project-home-hero"),
    intro = node("div", "", "project-home-intro");
  const tags = node("div", "", "ui-actions");
  for (const tag of overview.tags) tags.append(node("span", tag, "ui-chip"));
  intro.append(
    tags,
    node("span", "Read only", "project-home-read-only muted"),
    node("h3", overview.shortSummary || state.project.name),
  );
  intro.append(
    node("p", overview.description || "No project description recorded."),
  );
  const identity = node("dl");
  for (const [label, value] of [
    ["Project owner", featureVisibility().team && state.project.owner_name],
    ["Category", overview.category],
    ["Project number", projectNumber(state.project)],
  ])
    if (value) identity.append(window.BSUI.fieldRow(label, value).root);
  const cost = window.BSUI.fieldRow(
    "Estimated cost",
    totals.priced
      ? [
          money(totals.individual) + " parts",
          money(totals.bulk) + " full packages",
          ...(totals.priced < totals.total
            ? [totals.priced + " of " + totals.total + " priced"]
            : []),
        ].join(" · ")
      : "Not recorded",
  );
  cost.root.classList.add("project-home-cost");
  cost.root.title =
    "USD estimates. Part cost uses the quantities needed. Full-package cost rounds up to purchase quantities. Estimates exclude unpriced materials.";
  identity.append(cost.root);
  intro.append(identity);
  hero.append(photoGallery(ctx), intro);
  root.append(hero);
  const lower = node("div", "", "project-home-columns"),
    purpose = homeCard("Project purpose"),
    parts = homeCard("Parts & materials");
  const partsHeading = parts.querySelector("h3"),
    assemblies = bom.filter(({ item }) => item.is_assembly).length,
    partCount = bom.length - assemblies;
  partsHeading.classList.add("project-home-materials-heading");
  partsHeading.append(
    node(
      "span",
      partCount +
        (partCount === 1 ? " part" : " parts") +
        (assemblies
          ? " · " +
            assemblies +
            (assemblies === 1 ? " assembly" : " assemblies")
          : ""),
      "muted",
    ),
  );
  for (const [label, value] of [
    ["Purpose", overview.intent?.goal],
    ["Success criteria", overview.intent?.success],
  ])
    if (value) purpose.append(window.BSUI.fieldRow(label, value).root);
  if (!overview.intent?.goal && !overview.intent?.success)
    purpose.append(node("p", "No project purpose recorded.", "muted"));
  const table = dataTable(
    "Overview bill of materials",
    ["Part", "Quantity", "Unit"],
    { striped: true },
  );
  if (bom.length)
    setupBOMColumns(table.body.closest("table"), { view: "overview" });
  for (const row of bom)
    table.append([
      partLabel(row.item, row.item.name),
      String(row.quantity),
      row.unit,
    ]);
  parts.append(
    bom.length ? table.root : node("p", "No materials recorded.", "muted"),
  );
  lower.append(parts, purpose);
  root.append(lower);
  if (tools.length) {
    const section = homeCard("Tools");
    for (const { item } of tools)
      section.append(node("p", partLabel(item, item.name)));
    root.append(section);
  }
  const drawings = cadDrawings(state).get(null) || [];
  if (overview.cadLinks?.length || drawings.length) {
    const section = homeCard("CAD files");
    if (overview.cadLinks?.length)
      section.append(cadLinkRows(overview.cadLinks));
    for (const drawing of drawings) section.append(drawingRow(ctx, drawing));
    root.append(section);
  }
  return root;
}
