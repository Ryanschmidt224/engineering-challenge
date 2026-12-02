import { requestResult } from "./request-result.js";
import { applyCadDetails, cadDetails } from "./cad-link-model.js";
import { cadLinkEditor } from "./cad-link-editor.js";
import { partLabel } from "./project-presentation.js";
import { projectLabel } from "./project-identity.js";
import { normalizeOverview } from "./project-overview-model.js";
import { field, node } from "./workshop-ui.js";
import { editable, detailsFor } from "./project-editors.js";
import { fileLink } from "./project-information.js";
import { normalizeCadLinks } from "./cad-link-model.js";
import { cadLinkRows } from "./cad-link-view.js";
const button = (...args) => window.BSUI.button(...args);
export function projectCadLinks(ctx, item = null, { summary = false } = {}) {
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
  const files = item
    ? ctx.client.state.file_links
        .filter(
          (l) => l.item_id === item.id && l.active && l.role === "engineering",
        )
        .map((l) => ctx.client.state.files.find((f) => f.id === l.file_id))
        .filter(Boolean)
    : [];
  const section = window.BSUI.section({
    title: summary ? "Assembly CAD files" : "CAD files",
    role: item ? "engineering-file" : "summary-cad-files",
    count: links.length,
    countLabel: ["link", "links"],
  });
  section.body.append(
    node("p", "Files and folders linked from Dropbox.", "muted"),
  );
  const edit = (link = null, remove = false) => {
    const draft = link
      ? structuredClone(link)
      : {
          id: crypto.randomUUID(),
          name: item ? partLabel(item) : projectLabel(ctx.client.state.project),
          kind: "file",
          url: "",
        };
    const collect = () => {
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
              (current || []).map((l) => l.name + " — " + l.url).join("; "),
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
  const noteButton = button(note ? "Edit note" : "Add note", editNote);
  noteButton.dataset.pageEdit = "";
  window.BSUI.sectionActions(section.body, {
    primary: add,
    secondary: [noteButton],
  });
  if (note) section.body.append(window.BSUI.fieldRow("Note", note).root);
  for (const link of links) {
    const rows = cadLinkRows([
      {
        ...cadDetails(link.url),
        ...link,
        name: "Name not detected",
      },
    ]);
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
    rows.firstElementChild.append(actions);
    section.body.append(rows);
    let checked = false;
    section.root.addEventListener("toggle", async () => {
      if (!section.root.open || checked) return;
      checked = true;
      try {
        const metadata = await requestResult(
          "/api/project-engine/cad-metadata",
          {
            method: "POST",
            credentials: "same-origin",
            cache: "no-store",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ url: link.url }),
          },
        );
        if (!rows.isConnected || metadata.source !== "dropbox") return;
        const updated = cadLinkRows([
          {
            ...applyCadDetails(link, metadata),
            name: "Name not detected",
          },
        ]);
        rows
          .querySelector(".cad-link-details")
          .replaceWith(updated.querySelector(".cad-link-details"));
      } catch {
        /* Keep the saved link and details available offline. */
      }
    });
  }
  if (files.length) {
    const previous = node("details");
    previous.append(
      node("summary", "Previously uploaded files (" + files.length + ")"),
      node(
        "p",
        "Existing uploads remain available. Add new CAD through Dropbox.",
        "muted",
      ),
      ...files.map((file) => fileLink(ctx, file)),
    );
    section.body.append(previous);
  }
  section.body.append(
    node(
      "p",
      "Project backups preserve links, not the contents of Dropbox files.",
      "muted",
    ),
  );
  return section.root;
}
