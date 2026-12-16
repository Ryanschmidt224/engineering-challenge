import { requirePdfBytes, requirePdfDrawing } from "./cad-link-model.js";
import { node } from "./workshop-ui.js";
import { fileLink } from "./project-information.js";
import { confirmAction } from "./project-editors.js";
import { flagField } from "./project-attention.js";

export function cadDrawings(state, files = null) {
  const byOwner = new Map(),
    newest = new Map();
  const drawings = state.media
    .filter((row) => row.active && row.role === "drawing")
    .sort(
      (a, b) =>
        b.created_at.localeCompare(a.created_at) || b.sort_order - a.sort_order,
    );
  if (!drawings.length) return byOwner;
  files ??= new Map(state.files.map((file) => [file.id, file]));
  for (const row of drawings) {
    const file = files.get(row.file_id);
    if (!file) continue;
    const owner = row.item_id || null;
    if (!byOwner.has(owner)) byOwner.set(owner, []);
    const drawing = { row, file };
    const key = (owner || "project") + ":" + file.name;
    if (newest.has(key)) newest.get(key).latest = true;
    else newest.set(key, drawing);
    byOwner.get(owner).push(drawing);
  }
  return byOwner;
}

export function drawingLink(ctx, { row, file, latest }) {
  const detail = node("div", "", "cad-drawing"),
    download = fileLink(ctx, file),
    saved = node(
      "time",
      new Date(row.created_at).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "medium",
      }),
      "muted",
    );
  saved.dateTime = row.created_at;
  download.title = "Download " + file.name;
  detail.append(download, saved);
  if (latest) detail.append(node("small", "Latest upload", "muted"));
  return detail;
}

export function drawingActions(ctx, section, target, { row, file }) {
  const actions = node("div", "", "cad-link-actions");
  const remove = window.BSUI.button(
    "Remove PDF",
    () =>
      confirmAction(
        ctx,
        "Remove PDF drawing?",
        "Remove “" +
          file.name +
          "” from CAD files? The stored PDF and any saved revisions are kept.",
        "Remove PDF",
        (token) =>
          ctx.client.write(
            ctx.projectId,
            "/media/" + row.id + "/remove",
            "POST",
            {},
            token,
          ),
      ),
    { variant: "quiet", small: true },
  );
  remove.dataset.pageEdit = "";
  actions.append(remove);
  flagField(
    ctx,
    section.root.dataset.section,
    "drawing:" + row.id,
    file.name,
    target,
    actions,
  );
  return actions;
}

export function drawingRow(ctx, drawing, section = null) {
  const root = node("div", "", "cad-link-list"),
    entry = node("article", "", "cad-link-entry"),
    detail = node("div", "", "cad-link-details");
  detail.append(
    window.BSUI.fieldRow("PDF drawing", drawingLink(ctx, drawing)).root,
  );
  entry.append(detail);
  if (section) entry.append(drawingActions(ctx, section, entry, drawing));
  root.append(entry);
  return root;
}

export function addDrawingButton(ctx, section, itemId) {
  const { client, projectId } = ctx;
  const input = node("input"),
    feedback = node("div"),
    add = window.BSUI.button("Add PDF drawing", () => input.click());
  input.type = "file";
  input.accept = ".pdf,application/pdf";
  input.hidden = true;
  input.setAttribute("aria-label", "PDF drawing");
  feedback.setAttribute("role", "status");
  feedback.hidden = true;
  add.dataset.pageEdit = "";
  add.title = "Save a separate PDF copy up to 20 MB";
  section.body.append(input, feedback);
  section.root.dataset.cadOwner = itemId || projectId;
  input.onchange = () => {
    const [file] = input.files;
    input.value = "";
    if (file) void save(file, client.state.project.revision);
  };
  async function save(file, expectedRevision) {
    if (add.disabled) return;
    add.disabled = true;
    section.body.setAttribute("aria-busy", "true");
    feedback.hidden = false;
    feedback.textContent = "Saving " + file.name + "…";
    try {
      requirePdfDrawing(file.name, file.type);
      if (file.size > 20 * 1024 * 1024)
        throw Error("Choose a PDF drawing up to 20 MB.");
      requirePdfBytes(
        await file.slice(0, 16).arrayBuffer(),
        await file.slice(-1024).arrayBuffer(),
      );
      // Upload as support. Engineering admission would replace the part's existing file.
      const uploaded = await client.upload(projectId, file, {
        expectedRevision,
      });
      await client.write(
        projectId,
        "/media",
        "POST",
        {
          role: "drawing",
          itemId,
          fileId: uploaded.fileId,
        },
        uploaded.revision,
      );
      const reopen = section.root.isConnected && section.root.open;
      if (client.state.project.id !== projectId) return;
      if ((await ctx.refresh()) === false) {
        ctx.notify("PDF saved. Reload the project to see the drawing.");
        return;
      }
      client.acknowledge(projectId);
      ctx.notify("Saved " + file.name + " as a PDF drawing.");
      if (reopen) {
        const current = document.querySelector(
          '[data-cad-owner="' + (itemId || projectId) + '"]',
        );
        if (current) {
          current.open = true;
          current.scrollIntoView({ block: "nearest" });
        }
      }
    } catch (error) {
      feedback.replaceChildren(node("span", error.message, "error"));
      if (error.uncertain) {
        // Keep the File object and original revision so a lost reply replays the same save.
        const retry = window.BSUI.button(
          "Retry save",
          () => save(file, expectedRevision),
          { small: true },
        );
        retry.dataset.pageEdit = "";
        feedback.append(retry);
      }
      if (!section.root.isConnected) ctx.notify(error.message);
    } finally {
      add.disabled = false;
      section.body.removeAttribute("aria-busy");
    }
  }
  return add;
}
