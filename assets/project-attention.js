import { isItemLogEntry } from "./project-record-model.js";
import { normalizeOverview } from "./project-overview-model.js";
import { partLabel } from "./project-presentation.js";
import { field, node } from "./workshop-ui.js";
import { readControl } from "./part-page-mode.js";
import { editable } from "./project-editors.js";
import { attentionFlag } from "./attention-ui.js";

function attentionDialog(title) {
  const dialog = node("dialog");
  const content = node("div");
  const actions = node("div");
  const close = window.BSUI.button("Close", () => dialog.close());
  close.autofocus = true;
  actions.append(close);
  window.BSConfirmation.frame(dialog, { title, content, actions });
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  return { dialog, content, actions };
}

export function attentionNoteButton(ctx, note, save = null) {
  const open = () => {
    const title = "Needs attention note";
    if (!save) {
      const { dialog, content } = attentionDialog(title);
      content.append(node("p", note(), "project-instruction-text"));
      document.body.append(dialog);
      dialog.showModal();
      return;
    }
    let value = note();
    const editor = editable(
      { ...ctx, refresh: async () => true },
      title,
      "Save note",
      () => value.trim(),
      save,
      { confirmation: true },
    );
    const notes = field("Notes", value, (text) => (value = text), {
      type: "textarea",
    });
    const control = notes.querySelector("textarea");
    control.rows = 3;
    control.maxLength = 2500;
    editor.fields.append(notes);
  };
  const button = readControl(
    window.BSUI.button("See note", open, { variant: "quiet", small: true }),
  );
  button.setAttribute("aria-haspopup", "dialog");
  return button;
}

function logFlags(state, placementsByItem) {
  const entries = normalizeOverview(state.project.overview || {})
    .milestones.filter((entry) => entry.attention)
    .map((entry) => ({
      target: "build-test:" + entry.id,
      source: "Build & test log",
      title: entry.title,
      description: entry.attention,
      context: "Project details",
    }));
  for (const record of state.records.filter(isItemLogEntry)) {
    const placement = placementsByItem.get(record.item_id);
    if (!placement || !record.fields.attention) continue;
    entries.push({
      target: "build-test:" + record.id,
      itemId: record.item_id,
      occurrenceId: placement.row.id,
      source: "Build & test log",
      title: record.title,
      description: record.fields.attention,
      context: placement.name,
    });
  }
  return entries;
}

function placementFlags(placements) {
  return placements
    .filter(({ row }) => row.attention)
    .map(({ row, name }) => ({
      target: "placement:" + row.id,
      itemId: row.item_id,
      occurrenceId: row.id,
      placementOnly: true,
      source: "Build status",
      description: row.attention_note || "Review build status",
      context: name,
    }));
}

// Sources supply a description and a stable destination. The popup and flags
// do not depend on how each source stores its records.
export function projectAttention(ctx, tree) {
  function placementContext(row) {
    const path = tree.path(row);
    const part = path.pop();
    return [...path.map(({ name }) => name), partLabel(part, part.name)].join(
      " / ",
    );
  }
  const state = ctx.client.state,
    placements = state.occurrences.filter(tree.active).map((row) => ({
      row,
      name: placementContext(row),
    })),
    placementsByItem = new Map();
  for (const placement of placements)
    if (!placementsByItem.has(placement.row.item_id))
      placementsByItem.set(placement.row.item_id, placement);
  const entries = [
    ...logFlags(state, placementsByItem),
    ...placementFlags(placements),
  ];
  function show(matches, occurrence) {
    const { dialog, content, actions } = attentionDialog("Needs attention");
    const multiple = matches.length > 1;
    const results = node("ul", "", "project-attention-results");
    if (multiple) content.append(results);
    if (!matches.length) content.append(node("p", "Nothing needs attention."));
    for (const entry of matches) {
      const row = multiple ? node("li") : content;
      const context = occurrence ? placementContext(occurrence) : entry.context;
      row.append(
        node(
          "p",
          [context, entry.source, entry.title].filter(Boolean).join(" / "),
          "muted",
        ),
        node("p", entry.description),
      );
      const open = window.BSUI.button(
        entry.placementOnly ? "Open build status" : "Open log entry",
        () => {
          dialog.close();
          return ctx.navigate(
            ctx.projectId,
            entry.itemId || null,
            "part",
            occurrence?.id || entry.occurrenceId || null,
            { attention: entry.target },
          );
        },
        multiple ? { small: true } : { variant: "primary" },
      );
      if (multiple) {
        row.append(open);
        results.append(row);
      } else actions.append(open);
    }
    document.body.append(dialog);
    dialog.showModal();
  }
  function flag(title, matches, occurrence) {
    const control = window.BSUI.button("", () => show(matches, occurrence), {
      variant: "quiet",
      small: true,
      className: "project-attention-flag",
    });
    control.append(attentionFlag({ decorative: true }));
    control.setAttribute("aria-label", title + " (" + matches.length + ")");
    control.setAttribute("aria-haspopup", "dialog");
    control.title = title;
    return control;
  }
  return {
    header: flag("Needs attention", entries),
    projectFlag(assembly) {
      const matches = entries.filter(
        (entry) =>
          !entry.itemId ||
          (assembly &&
            (entry.placementOnly
              ? entry.occurrenceId === assembly.occurrence.id
              : entry.itemId === assembly.item.id)),
      );
      return matches.length
        ? flag("Project details needs attention", matches)
        : null;
    },
    itemFlag(item, occurrence) {
      const matches = entries.filter((entry) =>
        entry.placementOnly
          ? entry.occurrenceId === occurrence.id
          : entry.itemId === item.id,
      );
      return matches.length
        ? flag(item.name + " needs attention", matches, occurrence)
        : null;
    },
  };
}

export function revealProjectAttention(root, target) {
  if (!target) return;
  const entry = root.querySelector(
    '[data-attention-target="' + CSS.escape(target) + '"]',
  );
  if (!entry) return;
  for (
    let parent = entry;
    parent && parent !== root;
    parent = parent.parentElement
  )
    if (parent.tagName === "DETAILS") parent.open = true;
  entry.focus({ preventScroll: true });
  entry.scrollIntoView({ block: "nearest" });
}
