import { node } from "./workshop-ui.js?v=workshop-values-20261128";
import { summaryParts } from "./project-summary.js?v=single-workshop-specs-20261128";
import { projectCosts } from "./project-summary-cost.js?v=single-workshop-specs-20261128";
import { projectHomeData } from "./project-home-model.js?v=project-home-20261128";
import { projectNumber } from "./project-identity.js";
import { partLabel } from "./project-presentation.js?v=workshop-values-20261128";
import { photosFor } from "./project-media.js?v=single-workshop-specs-20261128";
import { projectTree } from "./project-tree-model.js";
import { summaryAssembly } from "./project-root-view.js";
import { cadLinkRows } from "./cad-link-view.js?v=cad-details-20261128";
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
  const entries = photos
    .map((row) => ({
      row,
      file: state.files.find((file) => file.id === row.file_id),
    }))
    .filter(
      ({ file }) =>
        file && /^image\/(jpeg|png|webp|gif|avif)$/.test(file.content_type),
    )
    .map(({ row, file }) => ({
      src:
        "/api/project-engine/projects/" +
        ctx.projectId +
        "/files/" +
        file.id +
        "?inline=1",
      alt: row.caption || file.name,
    }));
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
  const show = () => {
    image.src = entries[index].src;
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
    ["Project owner", state.project.owner_name],
    ["Project number", projectNumber(state.project)],
  ])
    if (value) identity.append(window.BSUI.fieldRow(label, value).root);
  intro.append(identity);
  hero.append(photoGallery(ctx), intro);
  root.append(hero);
  const money = (value) =>
      new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: "USD",
      }).format(value),
    stats = node("div", "", "project-home-stats");
  stats.append(
    homeStat(
      "Estimated part cost",
      totals.priced ? money(totals.individual) : "Not recorded",
      "USD · quantities used",
    ),
    homeStat(
      "Full-package cost",
      totals.priced ? money(totals.bulk) : "Not recorded",
      "USD · full packages",
    ),
    homeStat(
      "Bill of materials",
      String(bom.filter((row) => !row.item.is_assembly).length),
      "Distinct material rows; units stay separate",
    ),
  );
  root.append(stats);
  if (totals.priced < totals.total)
    root.append(
      node(
        "p",
        "Cost basis: " +
          totals.priced +
          " of " +
          totals.total +
          " materials priced. Estimates exclude unpriced materials.",
        "muted",
      ),
    );
  const lower = node("div", "", "project-home-columns"),
    purpose = homeCard("Project purpose"),
    parts = homeCard("Parts & materials");
  for (const [label, value] of [
    ["Purpose", overview.intent?.goal],
    ["Success criteria", overview.intent?.success],
  ])
    if (value) purpose.append(window.BSUI.fieldRow(label, value).root);
  if (!overview.intent?.goal && !overview.intent?.success)
    purpose.append(node("p", "No project purpose recorded.", "muted"));
  const table = dataTable("Overview bill of materials", [
    "Part",
    "Quantity",
    "Unit",
  ]);
  for (const row of bom)
    table.append([
      partLabel(row.item, row.item.name),
      String(row.quantity),
      row.unit,
    ]);
  parts.append(
    bom.length ? table.root : node("p", "No materials recorded.", "muted"),
  );
  lower.append(purpose, parts);
  root.append(lower);
  if (tools.length) {
    const section = homeCard("Tools");
    for (const { item } of tools)
      section.append(node("p", partLabel(item, item.name)));
    root.append(section);
  }
  if (overview.cadLinks?.length) {
    const section = homeCard("CAD files");
    section.append(cadLinkRows(overview.cadLinks));
    root.append(section);
  }
  return root;
}
