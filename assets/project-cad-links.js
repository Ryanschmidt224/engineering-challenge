import { requestResult } from "./request-result.js";
import {
  applyCadDetails,
  cadDetails,
  cadFileTypeLabel,
  normalizeCadLinks,
} from "./cad-link-model.js";
import { cadLinkEditor } from "./cad-link-editor.js";
import { partLabel } from "./project-presentation.js";
import { projectLabel } from "./project-identity.js";
import { normalizeOverview } from "./project-overview-model.js";
import { field, node } from "./workshop-ui.js";
import { editable, detailsFor } from "./project-editors.js";
import { fileLink } from "./project-information.js";
import { localAccess } from "./cad-helper-ui.js";
import { cadAccess, cadLinkAnchor, cadLinkRows } from "./cad-link-view.js";
import {
  addDrawingButton,
  cadDrawings,
  drawingActions,
  drawingLink,
  drawingRow,
} from "./project-cad-drawings.js";
import { dataTable } from "./data-table.js";
import { projectTree } from "./project-tree-model.js";
import { flagField, mountAttentionSummary } from "./project-attention.js";
const button = (...args) => window.BSUI.button(...args);
const resolvedLink = (link) => ({
  ...cadDetails(link.url),
  ...link,
  name: "Name not detected",
});

function engineeringFiles(state, files) {
  const byItem = new Map();
  for (const link of state.file_links) {
    const file = files.get(link.file_id);
    if (!link.active || link.role !== "engineering" || !link.item_id || !file)
      continue;
    if (!byItem.has(link.item_id)) byItem.set(link.item_id, []);
    byItem.get(link.item_id).push(file);
  }
  return byItem;
}

function partCadSources(state, filesByItem, drawingsByItem) {
  const tree = projectTree(state.items, state.occurrences);
  const sources = new Map();
  for (const placement of state.occurrences) {
    if (sources.has(placement.item_id) || !tree.active(placement)) continue;
    const item = tree.definitions.get(placement.item_id);
    const links = normalizeCadLinks(item.fields.cad_links || []);
    const files = filesByItem.get(item.id) || [];
    const drawings = drawingsByItem.get(item.id) || [];
    if (links.length || files.length || drawings.length)
      sources.set(item.id, { item, placement, links, files, drawings });
  }
  return [...sources.values()].sort((a, b) =>
    partLabel(a.item).localeCompare(partLabel(b.item), undefined, {
      numeric: true,
    }),
  );
}

function watchDropbox(section, link, update) {
  if (!link.url) return;
  async function refresh() {
    if (!section.root.open) return;
    section.root.removeEventListener("toggle", refresh);
    try {
      const metadata = await requestResult("/api/project-engine/cad-metadata", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: link.url }),
      });
      if (section.root.isConnected && metadata.source === "dropbox")
        update(resolvedLink(applyCadDetails(link, metadata)));
    } catch {
      /* Keep the saved link and details available offline. */
    }
  }
  if (section.root.open) void refresh();
  else section.root.addEventListener("toggle", refresh);
}

function projectCadTable(ctx, section, links, drawings, parts, linkActions) {
  let rendered = false;
  function render() {
    if (!section.root.open || rendered) return;
    rendered = true;
    section.root.removeEventListener("toggle", render);
    if (!links.length && !drawings.length && !parts.length) {
      section.body.append(
        node("p", "No CAD files or folders recorded.", "muted"),
      );
      return;
    }
    const table = dataTable(
      "Project CAD files",
      ["Source", "File or folder", "Type"],
      { striped: true },
    );
    table.root.classList.add("project-cad-table");
    table.root.tabIndex = 0;
    table.root.setAttribute("role", "region");
    table.root.setAttribute("aria-label", "CAD file list");
    for (const link of links) {
      const detail = resolvedLink(link);
      const anchor = cadLinkAnchor(detail);
      const cell = node("div");
      cell.append(anchor);
      if (link.localPath) cell.append(localAccess(link));
      cell.append(linkActions(link));
      const row = table.append(["Project", cell, cadFileTypeLabel(detail)]);
      flagField(
        ctx,
        "summary-cad-files",
        "cad:" + link.id,
        anchor.textContent,
        row,
        cell,
      );
      watchDropbox(section, link, (updated) => {
        anchor.textContent = updated.dropboxName || updated.name;
        row.cells[2].textContent = cadFileTypeLabel(updated);
      });
    }
    for (const drawing of drawings) {
      const cell = drawingLink(ctx, drawing);
      const row = table.append(["Project", cell, "PDF drawing"]);
      cell.append(drawingActions(ctx, section, row, drawing));
    }
    for (const { item, placement, links, files, drawings } of parts) {
      const source = () =>
        button(
          partLabel(item),
          () => ctx.navigate(ctx.projectId, item.id, "part", placement.id),
          { variant: "quiet", small: true },
        );
      for (const link of links) {
        const detail = resolvedLink(link);
        table.append([source(), cadAccess(detail), cadFileTypeLabel(detail)]);
      }
      for (const drawing of drawings)
        table.append([source(), drawingLink(ctx, drawing), "PDF drawing"]);
      for (const file of files) {
        const extension = file.name.match(/\.([a-z0-9_]{1,12})$/i)?.[1];
        const type = extension
          ? cadFileTypeLabel({ fileType: extension }) + " · existing upload"
          : "Existing upload";
        table.append([source(), fileLink(ctx, file), type]);
      }
    }
    section.body.append(table.root);
  }
  mountAttentionSummary(ctx, section, { prepare: render });
  section.root.addEventListener("toggle", render);
}

export function projectCadLinks(ctx, item = null) {
  const noteFor = (state) =>
    (item
      ? state.items.find((row) => row.id === item.id)?.fields.cad_note
      : normalizeOverview(state.project.overview || {}).cadNote) || "";
  const note = noteFor(ctx.client.state);
  const links = normalizeCadLinks(
    item
      ? item.fields.cad_links || []
      : normalizeOverview(ctx.client.state.project.overview || {}).cadLinks ||
          [],
  );
  function partData(fields) {
    const current = ctx.client.state.items.find((row) => row.id === item.id);
    if (!current) throw Error("This part is no longer available.");
    const details = detailsFor(current);
    Object.assign(details.fields, fields);
    return { details, occurrenceId: ctx.occurrenceId };
  }
  const saveCad = (data, token) =>
    ctx.client.write(
      ctx.projectId,
      item ? "/items/" + item.id : "/overview",
      "PATCH",
      data,
      token,
    );
  function editNote() {
    let value = note;
    const editor = editable(
      ctx,
      note ? "Edit CAD note" : "Add CAD note",
      "Save note",
      () =>
        item
          ? partData({ cad_note: value })
          : { action: "cad-note", cadNote: value },
      saveCad,
      {
        review: (state) =>
          node("p", noteFor(state) || "There is no saved CAD note."),
      },
    );
    const row = field(
      "Note",
      value,
      (text) => {
        value = text;
      },
      { type: "textarea" },
    );
    const textarea = row.querySelector("textarea");
    textarea.maxLength = 4000;
    textarea.rows = 4;
    editor.fields.append(row);
  }
  const state = ctx.client.state;
  const filesById = new Map(state.files.map((file) => [file.id, file]));
  const filesByItem = engineeringFiles(state, filesById);
  const files = item ? filesByItem.get(item.id) || [] : [];
  const drawingsByItem = cadDrawings(state, filesById);
  const drawings = drawingsByItem.get(item?.id || null) || [];
  const parts = item ? [] : partCadSources(state, filesByItem, drawingsByItem);
  const section = window.BSUI.section({
    title: "CAD files",
    role: item ? "engineering-file" : "summary-cad-files",
    count:
      links.length +
      drawings.length +
      files.length +
      parts.reduce(
        (total, part) =>
          total + part.links.length + part.files.length + part.drawings.length,
        0,
      ),
    countLabel: ["file or folder", "files and folders"],
  });
  const edit = (link = null, remove = false, local = false) => {
    const draft = link
      ? structuredClone(link)
      : {
          id: crypto.randomUUID(),
          name: item ? partLabel(item) : projectLabel(ctx.client.state.project),
          kind: "file",
          url: "",
        };
    const collect = () => {
      if (!remove && !draft.url && !draft.localPath)
        throw Error("Enter a Dropbox link or a local path.");
      const current = item
        ? ctx.client.state.items.find((row) => row.id === item.id)
        : null;
      if (item && !current) throw Error("This part is no longer available.");
      let next = normalizeCadLinks(
        item
          ? current.fields.cad_links || []
          : normalizeOverview(ctx.client.state.project.overview || {})
              .cadLinks || [],
      );
      if (remove) next = next.filter((row) => row.id !== draft.id);
      else {
        draft.name = item
          ? partLabel(current)
          : projectLabel(ctx.client.state.project);
        const clean = normalizeCadLinks([draft])[0],
          at = next.findIndex((row) => row.id === clean.id);
        if (at < 0) next.push(clean);
        else next[at] = clean;
      }
      next = normalizeCadLinks(next);
      return item
        ? partData({ cad_links: next })
        : { action: "cad-links", cadLinks: next };
    };
    const editor = editable(
      ctx,
      remove
        ? "Remove CAD link?"
        : link
          ? "Edit Dropbox link"
          : local
            ? "Add local file"
            : "Add Dropbox link",
      remove ? "Remove link" : "Save link",
      collect,
      saveCad,
      {
        confirmation: remove,
        review: (state) => {
          const current = item
            ? state.items.find((row) => row.id === item.id)?.fields.cad_links
            : normalizeOverview(state.project.overview || {}).cadLinks;
          const text = node(
            "p",
            "Current saved CAD links: " +
              (current || [])
                .map(
                  (l) =>
                    l.name +
                    " — " +
                    [l.url, l.localPath].filter(Boolean).join(" · "),
                )
                .join("; "),
          );
          return text;
        },
      },
    );
    if (remove)
      editor.fields.append(
        node(
          "p",
          "Remove “" +
            draft.name +
            "” from this page? The Dropbox file or folder is kept.",
        ),
      );
    else {
      cadLinkEditor(
        editor.fields,
        draft,
        item ? partLabel(item) : projectLabel(ctx.client.state.project),
      );
    }
  };
  const add = button("Add Dropbox link", () => edit());
  add.dataset.pageEdit = "";
  const localAdd = button("Add local file", () => edit(null, false, true));
  localAdd.dataset.pageEdit = "";
  const noteButton = button(note ? "Edit note" : "Add note", editNote);
  noteButton.dataset.pageEdit = "";
  window.BSUI.sectionActions(section.body, {
    primary: add,
    secondary: [
      localAdd,
      addDrawingButton(ctx, section, item?.id || null),
      noteButton,
    ],
  });
  if (note) {
    const row = window.BSUI.fieldRow("Note", note);
    row.body.classList.add("project-field-with-flag");
    flagField(
      ctx,
      section.root.dataset.section,
      "cad-note",
      "CAD note",
      row.root,
      row.body,
    );
    section.body.append(row.root);
  }
  function linkActions(link) {
    const actions = node("div", "", "cad-link-actions");
    for (const control of [
      button("Edit", () => edit(link), { variant: "quiet", small: true }),
      button("Remove link", () => edit(link, true), {
        variant: "quiet",
        small: true,
      }),
    ]) {
      control.dataset.pageEdit = "";
      actions.append(control);
    }
    return actions;
  }
  if (!item) {
    projectCadTable(ctx, section, links, drawings, parts, linkActions);
    return section.root;
  }
  mountAttentionSummary(ctx, section);
  for (const link of links) {
    const rows = cadLinkRows([resolvedLink(link)]);
    const actions = linkActions(link);
    rows.firstElementChild.append(actions);
    const detail = resolvedLink(link);
    flagField(
      ctx,
      "engineering-file",
      "cad:" + link.id,
      detail.dropboxName || detail.name,
      rows.firstElementChild,
      actions,
    );
    section.body.append(rows);
    watchDropbox(section, link, (detail) => {
      const updated = cadLinkRows([detail]);
      rows
        .querySelector(".cad-link-details")
        .replaceWith(updated.querySelector(".cad-link-details"));
    });
  }
  for (const drawing of drawings)
    section.body.append(drawingRow(ctx, drawing, section));
  if (files.length) {
    const previous = node("details");
    previous.append(
      node("summary", "Previously uploaded files (" + files.length + ")"),
      ...files.map((file) => {
        const row = node("div", "", "project-field-with-flag");
        row.append(fileLink(ctx, file));
        return flagField(
          ctx,
          "engineering-file",
          "upload:" + file.id,
          file.name,
          row,
        );
      }),
    );
    section.body.append(previous);
  }
  section.body.append(
    node(
      "p",
      "Project backups include saved PDFs, Dropbox links and relative paths. Linked files stay in Dropbox.",
      "muted",
    ),
  );
  return section.root;
}
