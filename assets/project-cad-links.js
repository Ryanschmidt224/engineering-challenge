import { button } from "./ui.js";
import { featureVisibility } from "./feature-visibility.js";
import { requestResult } from "./request-result.js";
import {
  applyCadDetails,
  dropboxDownloadUrl,
  cadDetails,
  cadFileTypeLabel,
  normalizeCadLinks,
  localCadDetails,
} from "./cad-link-model.js";
import { cadLinkEditor } from "./cad-link-editor.js";
import { partLabel, revisionLetter } from "./project-presentation.js";
import { projectLabel } from "./project-identity.js";
import { normalizeOverview } from "./project-overview-model.js";
import { checkbox, field, node } from "./workshop-ui.js";
import { editable, detailsFor } from "./project-editors.js";
import { fileLink } from "./project-information.js";
import { localAccess } from "./cad-helper-ui.js";
import { cadLinkAnchor } from "./cad-link-view.js";
import { readControl } from "./part-page-mode.js";
import {
  archivedName,
  isCadModelName,
  checkVendorFile,
} from "./cad-vendor-model.js";
import { recordEditor, vendorHistory } from "./cad-vendor-history.js";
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

function cadPanel(title, entries, add, label) {
  const panel = window.BSUI.section({
    title,
    open: true,
    quiet: true,
    count: entries.length,
    countLabel: [label, label + "s"],
  });
  panel.aside.append(add);
  return panel;
}

function sourceLink(ctx, source) {
  return source
    ? readControl(
        button(
          partLabel(source.item),
          () =>
            ctx.navigate(
              ctx.projectId,
              source.item.id,
              "part",
              source.placement.id,
            ),
          { variant: "quiet", small: true },
        ),
      )
    : "Project";
}

function downloadLink(link) {
  const anchor = node("a", "Download", "ui-button ui-button--small");
  anchor.href = dropboxDownloadUrl(link.url);
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  anchor.title = "Download the current Dropbox file";
  return anchor;
}

function renderLinkTables(
  ctx,
  section,
  sources,
  { project, add, localAdd, linkActions },
) {
  const entries = sources.flatMap((source, index) =>
    source.links.map((link) => ({ source, link, own: index === 0 })),
  );
  const data = entries.filter((row) => row.link.url),
    shortcuts = entries.filter((row) => row.link.localPath);
  const live = cadPanel("Live Dropbox downloads", data, add, "link"),
    local = cadPanel(
      "Local Dropbox shortcuts",
      shortcuts,
      localAdd,
      "shortcut",
    );
  if (!data.length)
    live.body.append(node("p", "No Dropbox links saved.", "muted"));
  if (!shortcuts.length)
    local.body.append(
      node(
        "p",
        "No shortcuts saved. Choose a file or folder inside your synced Dropbox.",
        "muted",
      ),
    );
  if (shortcuts.length) {
    const setup = node("a", "Windows setup");
    setup.href = "/website-settings.html#dropbox";
    setup.target = "_blank";
    setup.rel = "noopener";
    local.aside.prepend(setup);
  }
  function rowActions(target, link, command, isLocal, own) {
    const actions = own
      ? linkActions(link, isLocal)
      : node("div", "", "cad-link-actions");
    if (command) actions.prepend(command);
    if (own && (!isLocal || !link.url))
      flagField(
        ctx,
        section.root.dataset.section,
        "cad:" + link.id,
        link.description || link.dropboxName || link.localPath || link.name,
        target,
        actions,
      );
    return actions;
  }
  if (data.length) {
    const table = dataTable(
      project ? "Project CAD files" : "Live Dropbox downloads",
      project
        ? ["Source", "File or folder", "Type"]
        : ["File or folder", "Description", "Rev", "Action"],
      { striped: true },
    );
    table.root.classList.add("project-cad-table");
    table.root.tabIndex = 0;
    table.root.setAttribute("role", "region");
    table.root.setAttribute("aria-label", "CAD file list");
    const outOfDate = new Set();
    const placements =
      !project &&
      ctx.client.state.libraryItems?.find(
        (row) =>
          row.projectId === ctx.projectId && row.itemId === sources[0].item?.id,
      )?.uses;
    for (const { source, link, own } of data) {
      const detail = resolvedLink(link),
        anchor = cadLinkAnchor(detail);
      const cell = node("div");
      cell.append(anchor);
      if (project) {
        const label = [
          link.description,
          link.revision && "Rev " + link.revision,
        ]
          .filter(Boolean)
          .join(" · ");
        if (label) cell.append(node("div", label, "muted"));
      }
      const row = table.append(
        project
          ? [
              sourceLink(ctx, own ? null : source),
              cell,
              cadFileTypeLabel(detail),
            ]
          : [
              cell,
              link.description || cadFileTypeLabel(detail),
              link.revision || "—",
              "",
            ],
      );
      const actions = rowActions(
        row,
        link,
        link.kind === "file" ? downloadLink(link) : null,
        false,
        own,
      );
      (project ? cell : row.cells[3]).append(actions);
      const version =
        source.item && revisionLetter(source.item.revision_level || 1);
      if (version && link.revision && version !== link.revision.toUpperCase())
        outOfDate.add(partLabel(source.item) + " uses Rev " + version + ".");
      if (placements)
        for (const use of placements) {
          const current = revisionLetter(use.revision_level || 1);
          if (
            use.projectId !== ctx.projectId &&
            current !== (link.revision?.toUpperCase() || version)
          )
            outOfDate.add(use.projectName + " uses Rev " + current + ".");
        }
      if (own)
        watchDropbox(section, link, (updated) => {
          anchor.textContent = updated.dropboxName || updated.name;
          if (project || !link.description)
            row.cells[project ? 2 : 1].textContent = cadFileTypeLabel(updated);
        });
    }
    if (outOfDate.size)
      live.body.append(
        node(
          "p",
          [...outOfDate].join(" ") +
            " Check the revision before using a live file.",
          "muted",
        ),
      );
    live.body.append(table.root);
  }
  if (shortcuts.length) {
    const table = dataTable(
      "Local Dropbox shortcuts",
      [...(project ? ["Source"] : []), "Label", "File or folder", "Action"],
      { striped: true },
    );
    for (const { source, link, own } of shortcuts) {
      const access = localAccess({ ...link, url: "" });
      const name = node("div", link.localPath.split("/").at(-1));
      name.title = link.localPath;
      const row = table.append([
        ...(project ? [sourceLink(ctx, own ? null : source)] : []),
        link.description || cadFileTypeLabel(localCadDetails(link)),
        name,
        access,
      ]);
      row.cells[row.cells.length - 1].append(
        rowActions(row, link, null, true, own),
      );
    }
    local.body.append(table.root);
  }
  section.body.append(live.root, local.root);
  return data.length;
}

function projectUploads(ctx, section, sources, hasLinks) {
  const entries = sources.filter(
    (source) => source.drawings.length || source.files.length,
  );
  if (!entries.length) return;
  const table = dataTable(
    hasLinks ? "Saved CAD copies" : "Project CAD files",
    ["Source", "File", "Type"],
    { striped: true },
  );
  table.root.classList.add("project-cad-table");
  for (const source of entries) {
    const from = () => sourceLink(ctx, source.item ? source : null);
    for (const drawing of source.drawings) {
      const cell = drawingLink(ctx, drawing);
      const row = table.append([from(), cell, "PDF drawing"]);
      if (!source.item) cell.append(drawingActions(ctx, section, row, drawing));
    }
    for (const file of source.files) {
      const extension = file.name.match(/\.([a-z0-9_]{1,12})$/i)?.[1];
      const type = extension
        ? cadFileTypeLabel({ fileType: extension }) + " · existing upload"
        : "Existing upload";
      table.append([from(), fileLink(ctx, file), type]);
    }
  }
  section.body.append(node("h3", "Saved drawings and uploads"), table.root);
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
  const sources = [
    { item, placement: { id: ctx.occurrenceId }, links, drawings, files },
    ...parts,
  ];
  const models = (state.cad_models || []).filter(
    (row) => row.item_id === item?.id,
  );
  const sends = (state.cad_sends || []).filter(
    (row) => !item || row.item_id === item.id,
  );
  const section = window.BSUI.section({
    title: "CAD files",
    role: item ? "engineering-file" : "summary-cad-files",
    count:
      links.length +
      drawings.length +
      files.length +
      models.length +
      sends.reduce(
        (sum, row) =>
          sum + row.payload.fileIds.length - Number(!!row.payload.modelId),
        0,
      ) +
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
          ...(item && !local
            ? { revision: revisionLetter(item.revision_level || 1) }
            : {}),
          url: "",
        };
    const collect = () => {
      if (!remove && !draft.url && !draft.localPath)
        throw Error(
          link
            ? "Enter a Dropbox link or a local path."
            : local
              ? "Enter a path inside your Dropbox."
              : "Paste a Dropbox share link.",
        );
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
      if (remove) {
        next = next.flatMap((row) => {
          if (row.id !== draft.id) return [row];
          if (!row.localPath || !row.url) return [];
          const remaining = { ...row };
          if (local) delete remaining.localPath;
          else {
            remaining.url = "";
            delete remaining.dropboxName;
            delete remaining.checkedAt;
            Object.assign(
              remaining,
              applyCadDetails(remaining, localCadDetails(remaining)),
            );
          }
          return [remaining];
        });
      } else {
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
            (local ? draft.localPath : draft.dropboxName || draft.name) +
            "” from this page? The Dropbox file or folder is kept." +
            (draft.localPath && draft.url
              ? local
                ? " The web link remains."
                : " The local shortcut remains."
              : ""),
        ),
      );
    else {
      cadLinkEditor(
        editor.fields,
        draft,
        item ? partLabel(item) : projectLabel(ctx.client.state.project),
        link ? "edit" : local ? "local" : "live",
      );
    }
  };
  const add = button("Add Dropbox link", () => edit(), { small: true });
  add.dataset.pageEdit = "";
  const localAdd = button("Add local file", () => edit(null, false, true), {
    small: true,
  });
  localAdd.dataset.pageEdit = "";
  const noteButton = button(note ? "Edit note" : "Add note", editNote);
  noteButton.dataset.pageEdit = "";
  window.BSUI.sectionActions(section.body, {
    primary: addDrawingButton(ctx, section, item?.id || null),
    secondary: [noteButton],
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
  function linkActions(link, isLocal) {
    const actions = node("div", "", "cad-link-actions");
    for (const control of [
      button("Edit", () => edit(link), { variant: "quiet", small: true }),
      button("Remove link", () => edit(link, true, isLocal), {
        variant: "quiet",
        small: true,
      }),
    ]) {
      control.dataset.pageEdit = "";
      actions.append(control);
    }
    return actions;
  }
  let rendered = false;
  function render() {
    if (rendered || (!section.root.open && !files.length)) return;
    rendered = true;
    section.root.removeEventListener("toggle", render);
    if (
      item?.kind === "part" &&
      !state.libraryLinks?.some((link) => link.item_id === item.id)
    ) {
      // Existing uploads may render while collapsed for restore. The optional
      // model editor and comparison controls only load on opening CAD files.
      const pending = node("div", "", "muted");
      section.body.append(pending);
      async function loadModels() {
        if (!section.root.open) return;
        section.root.removeEventListener("toggle", loadModels);
        pending.textContent = "Loading saved models…";
        try {
          const { modelHistory } = await import("./cad-model-history.js");
          pending.replaceWith(
            modelHistory({
              ctx,
              source: sources[0],
              models,
              sends,
              files: filesById,
              purchasing: featureVisibility().purchasing,
              controls: {
                archivedName,
                isCadModelName,
                checkVendorFile,
                recordEditor,
                editable,
                fileLink,
                revisionLetter,
                checkbox,
                field,
                node,
                readControl,
                requestResult,
              },
            }),
          );
        } catch {
          pending.replaceChildren(
            node("span", "Saved models could not be loaded. "),
            readControl(
              button("Reload page", () => location.reload(), { small: true }),
            ),
          );
        }
      }
      if (section.root.open) void loadModels();
      else section.root.addEventListener("toggle", loadModels);
    }
    if (featureVisibility().purchasing)
      section.body.append(vendorHistory(ctx, sources, sends, filesById, !item));
    const hasLinks = renderLinkTables(ctx, section, sources, {
      project: !item,
      add,
      localAdd,
      linkActions,
    });
    if (!item) {
      projectUploads(ctx, section, sources, hasLinks);
      return;
    }
    if (drawings.length) section.body.append(node("h3", "Saved PDF drawings"));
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
  }
  mountAttentionSummary(ctx, section, { prepare: render });
  // Existing engineering uploads must be reachable after restore even before
  // the section is expanded. Dropbox metadata still waits for the first open.
  if (files.length || section.root.open) render();
  else section.root.addEventListener("toggle", render);
  return section.root;
}
