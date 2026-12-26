import { photosFor, galleryEntries } from "../project-media.js";
import { createProjectClient } from "../project-client.js";
import { initProjectSignin } from "../project-signin.js";
import { changeInventory, getWorkflow } from "../inventory-client.js";
import { node } from "../workshop-ui.js";
import { orderPath } from "../work-tabs.js";
import { partHref, placementHref } from "../part-links.js";
import { openWorkOrder } from "./work-order-dialog.js";
import { orderStatus } from "./job-status.js";

// Load live part notes and purchasing choices only when an order is opened.
// All writes, revisions and completion checks use the regular order editor.
export async function openQueueEditor(host, context, job, view) {
  if (!host.isConnected) return;
  const url = new URL(location.href);
  const query = url.searchParams;
  // Only allow a return to this job’s own part or exact placement.
  const routes = [placementHref(job), ...(job.partId ? [partHref(job)] : [])];
  const target = query.get("returnTo");
  const original = routes
    .map((path) => path + "&show=manufacturing")
    .find((path) => path === target);
  const back = node(
    "a",
    original
      ? "Back to part"
      : "Back to " + (view === "done" ? "Completed" : "Open"),
  );
  back.href =
    original || orderPath(view, query.get("person"), query.get("partId"));
  const actions = node("div", "", "shop-actions");
  actions.append(back);

  const region = node("section", "", "project-part-page is-editing");
  region.dataset.section = "manufacturing";
  const editor = node("div", "", "wo-dialog-host");
  region.append(editor);
  host.append(actions, region);
  editor.textContent = "Loading " + job.number + "…";
  const client = createProjectClient();
  const purchasing =
    context.features.purchasing &&
    job.operations.some((op) => op.source === "outside");
  const load = () => getWorkflow(job.projectId);
  const [project, state] = await Promise.all([
    client.load(job.projectId),
    purchasing ? load() : context.state,
  ]);
  if (!host.isConnected) return;
  if (target && !original) {
    const placement = project.occurrences?.find(
      (row) =>
        row.item_id === job.itemId &&
        target ===
          placementHref({ ...job, occurrenceId: row.id }) +
            "&show=manufacturing",
    );
    if (placement) {
      back.href =
        placementHref({ ...job, occurrenceId: placement.id }) +
        "&show=manufacturing";
      back.textContent = "Back to part";
    }
  }
  const order = state.workOrders.find((row) => row.id === job.id);
  const item = project.items.find((row) => row.id === job.itemId);
  if (!order || !item) {
    editor.replaceChildren();
    throw Error(
      "This work order has changed. Refresh to check the latest records.",
    );
  }
  if (
    query.has("operation") &&
    !order.operations.some((op) => op.id === query.get("operation"))
  )
    throw Error("This operation is not part of this work order.");
  const plan = item.fields?.manufacturing;
  const pinned = project.libraryLinks?.find((pin) => pin.item_id === item.id);
  const notes = pinned ? project.manufacturingNotes?.[item.id] : plan;
  const sharedNotes = node("div", "", "mfg-scoped-note");
  sharedNotes.append(
    node("span", "Part notes"),
    node("span", notes?.partNotes || "—"),
    node("small", "All orders"),
  );
  document.title = [
    order.number,
    order.partNumber,
    "Work Orders — Building Schmidt",
  ]
    .filter(Boolean)
    .join(" · ");
  const photo = node("button", "", "wo-photo project-photo-gallery");
  photo.type = "button";
  photo.disabled = true;
  photo.textContent = "No part photo";
  function displayPhoto(source, id) {
    const entries = galleryEntries(
      { client: { state: source }, projectId: source.project.id },
      photosFor(source, id),
    );
    if (!entries.length) return;
    const image = node("img");
    image.alt = order.partName;
    image.dataset.photoId = entries[0].id;
    image.src = entries[0].src + "&size=preview";
    photo.bsPhotoGallery = () => entries;
    photo.replaceChildren(image);
    photo.disabled = false;
    photo.setAttribute("aria-label", "Enlarge part photo");
    photo.onclick = () => window.BSPhotoViewer.open(image);
  }
  if (pinned)
    createProjectClient()
      .load(pinned.source_project_id)
      .then((src) => displayPhoto(src, pinned.source_item_id))
      .catch(() => {
        photo.textContent = "Part photo unavailable";
      });
  else displayPhoto(project, item.id);
  const ctx = {
    photo,
    projectId: job.projectId,
    client,
    notify: context.notify,
    signIn: initProjectSignin(),
  };
  function guard(event) {
    if (!host.isConnected) {
      window.removeEventListener("beforeunload", guard);
      return;
    }
    if (!editor.querySelector('[data-unsaved-page-edit],[aria-busy="true"]'))
      return;
    event.preventDefault();
    event.returnValue = true;
  }
  const leave = (href) => {
    window.removeEventListener("beforeunload", guard);
    location.replace(href);
  };
  const viewer = openWorkOrder({
    ctx,
    sharedNotes,
    orderStatus,
    item,
    host: editor,
    state,
    order,
    operationId: query.get("operation"),
    materialStockId: context.features.inventory ? query.get("materials") : null,
    operationNotesFor(job, op) {
      const live = pinned
        ? notes?.operationNotes?.[op.sourceOpId]
        : plan?.operations?.find((step) => step.id === op.sourceOpId)
            ?.partNotes;
      return live ?? op.partNotes ?? "";
    },
    refresh: load,
    async change(command, snapshot) {
      const saved = await changeInventory(snapshot, command);
      if (!purchasing) return saved;
      try {
        const latest = await load();
        return { ...saved, ...latest, savedRevision: saved.revision };
      } catch {
        // The original receipt was committed. Never repeat the stock write.
        context.notify("Saved. Refresh to update purchasing information.");
        return saved;
      }
    },
    selectOrder(next) {
      query.set("job", next.id);
      query.delete("materials");
      query.delete("operation");
      leave(url.href);
    },
    onClose: () => leave(back.href),
  });
  window.addEventListener("beforeunload", guard);
  back.onclick = (event) => {
    if (
      event.button ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    viewer.close();
  };
}
