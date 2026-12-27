import { featureVisibility } from "./feature-visibility.js";
import { releaseHref } from "./part-release-status.js";
import { node } from "./workshop-ui.js";
import { configurationView } from "./project-information.js";
import { revisionLetter } from "./project-presentation.js";
import { orderedPhotoGallery, photosFor } from "./project-media.js";
import { readControl } from "./part-page-mode.js";
import { partVariants } from "./part-variants.js";
import { partHref } from "./part-links.js";

export function libraryReference(ctx, item) {
  const state = ctx.client.state;
  const pin = state.libraryLinks?.find((link) => link.item_id === item.id);
  const projectId = pin?.source_project_id || ctx.projectId;
  const itemId = pin?.source_item_id || item.id;
  const source = state.libraryItems?.find(
    (row) => row.projectId === projectId && row.itemId === itemId,
  );
  const params = new URLSearchParams(
    source?.partId
      ? { partId: source.partId }
      : { project: projectId, item: itemId },
  );
  const usage = node("a", "Where used");
  usage.href = "/items.html?" + params;
  const original = node(
    "a",
    item.fields.variant?.original ? "Open modified item" : "Open original",
    "ui-button",
  );
  original.href = partHref(source || { projectId, itemId }, {
    details: !!source?.variant,
  });
  const selection = state.selections?.find((row) => row.id === item.id);
  const eligible =
    source?.kind === "part" &&
    !source.is_assembly &&
    !source.archived &&
    source.occurrenceId &&
    (!selection || selection.product_id);
  const membership = eligible ? node("a", "Catalog membership") : null;
  if (membership) {
    membership.href =
      "/items.html?" +
      new URLSearchParams(
        source.partId
          ? { membership: "1", partId: source.partId }
          : { membership: itemId, project: projectId },
      );
    membership.title = "Manage the catalog listing on the original part.";
  }
  const links = [usage];
  const features = featureVisibility();
  if (
    features.production &&
    !item.fields.assemblyConfig &&
    !source?.assemblyConfig &&
    (features.team || features.inventory) &&
    source?.kind === "part" &&
    source.partId &&
    !source.archived &&
    !pin
  ) {
    const settings = node("a", "Release settings");
    settings.href =
      "/inventory.html?setup=" +
      encodeURIComponent(source.partId) +
      "#manufacturing";
    links.push(settings);
  }
  if (
    featureVisibility().inventory &&
    !item.fields.assemblyConfig &&
    !source?.assemblyConfig &&
    item.kind === "part" &&
    (!selection || selection.product_id)
  ) {
    const placement = state.occurrences.find(
      (row) => row.id === ctx.occurrenceId,
    );
    const stock = node("a", "Inventory");
    const target =
      !pin && source?.partId
        ? { partId: source.partId }
        : { project: ctx.projectId, item: item.id };
    stock.href =
      "/inventory.html?" +
      new URLSearchParams({ ...target, unit: placement?.unit || "pcs" }) +
      "#stock";
    links.push(stock);
  }
  return { pin, source, usage, original, membership, links };
}

export function savedItemPanel(ctx, item, ref, controls = null) {
  const panel = node("section", "", "project-part-overview");
  const header = node("div", "", "project-part-header-body");
  const identity = node("div", "", "project-part-identity");
  const version = revisionLetter(item.revision_level || 1);
  const source = ref.source;
  const linkedName = item.fields.variant?.original
    ? "modified item"
    : "original";
  const release = ref.pin?.release;
  const latest = source?.release;
  const current =
    source && revisionLetter(latest?.level || source.revision_level || 1);
  const actions = node("div", "", "ui-actions");
  identity.append(
    node("h2", item.part_number + " · " + item.name, "project-part-title"),
    node(
      "p",
      controls && latest
        ? (release
            ? "This assembly uses released revision " +
              revisionLetter(release.level) +
              "."
            : "Assembly revision " +
              version +
              " has no manufacturing release.") +
            (release?.releaseId !== latest.releaseId
              ? " The original is at released revision " + current + "."
              : "") +
            " Open the release for issued files and instructions."
        : controls
          ? "This assembly uses revision " +
            version +
            (current && current !== version
              ? ". The " + linkedName + " is now at revision " + current
              : "") +
            ". Open the " +
            linkedName +
            " for files, instructions and engineering changes."
          : "Archived placement · Revision " +
            version +
            ". You can reuse this item from Items or restore its placement from History.",
      "muted",
    ),
  );
  if (source && controls && latest) {
    const target = release || latest,
      link = node(
        "a",
        (release ? "Released " : "Latest release ") +
          revisionLetter(target.level),
        "ui-button",
      );
    link.href = releaseHref(source, target.releaseId);
    actions.append(link);
  }
  if (ref.pin)
    actions.append(
      ref.original,
      readControl(
        window.BSUI.button("View local history", () =>
          ctx.openHistory(item.id),
        ),
      ),
    );
  if (!controls)
    actions.append(
      readControl(window.BSUI.button("View archive", ctx.openArchive)),
    );
  actions.append(...(controls ? ref.links : [ref.usage]));
  if (ref.membership && controls) actions.append(ref.membership);
  identity.append(actions);
  header.append(identity);
  if (controls) header.append(controls);
  panel.append(header);
  const details = window.BSUI.section({
    title: item.kind === "code" ? "Software details" : "Part details",
    role: "details",
    open: true,
  });
  details.body.append(
    configurationView(
      { snapshot: { item } },
      latest ? "Saved assembly copy" : "Saved details",
      {
        includeBuild: false,
        includeCadLinks: !latest,
      },
    ),
  );
  if (controls) partVariants(ctx, item, details, ref);
  const sections = [panel, details.root];
  if (ref.pin && photosFor(ctx.client.state, item.id).length) {
    const photos = window.BSUI.section({
      title: "Local photos",
      role: "local-photos",
    });
    photos.body.append(
      node("p", "Photos kept from this assembly before linking.", "muted"),
      orderedPhotoGallery(ctx, { itemId: item.id, readOnly: true }),
    );
    sections.push(photos.root);
  }
  return sections;
}
