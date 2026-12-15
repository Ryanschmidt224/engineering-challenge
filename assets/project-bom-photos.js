import { galleryEntries, photosFor } from "./project-media.js";
import { projectPhotoUrl } from "./project-photo-urls.js";
import { partLabel } from "./project-presentation.js";
import { node } from "./workshop-ui.js";

// Each displayed row contributes just its main image. Use the row as the key
// because the same part can have a separate line for each unit.
export function bomPhotos(ctx, rows) {
  const entries = new Map();
  for (const row of rows) {
    const main = photosFor(ctx.client.state, row.item.id).slice(0, 1);
    const [entry] = galleryEntries(ctx, main);
    if (entry)
      entries.set(row, {
        id: entry.id + ":" + row.unit,
        src: entry.src,
        thumb: projectPhotoUrl(ctx.projectId, main[0].file_id, "thumb"),
        alt: partLabel(row.item, row.item.name),
      });
  }
  const gallery = () => [...entries.values()];
  const missing = () => node("span", "—", "muted");
  return (row) => {
    const entry = entries.get(row);
    if (!entry) return missing();
    const image = node("img");
    const button = window.BSUI.button(
      "",
      () => window.BSPhotoViewer.open(image),
      {
        className: "project-bom-thumb project-photo-gallery",
        variant: "quiet",
      },
    );
    button.bsPhotoGallery = gallery;
    button.setAttribute("aria-label", "Enlarge photo of " + entry.alt);
    button.setAttribute("aria-haspopup", "dialog");
    image.dataset.photoId = entry.id;
    image.alt = entry.alt;
    image.loading = "lazy";
    image.decoding = "async";
    image.fetchPriority = "low";
    image.onerror = () => {
      entries.delete(row);
      button.replaceWith(missing());
    };
    image.src = entry.thumb;
    button.append(image);
    return button;
  };
}
