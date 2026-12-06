import { isItemLogEntry } from "./project-record-model.js";
import { normalizeOverview } from "./project-overview-model.js";
import { field, node } from "./workshop-ui.js";
import { readControl } from "./part-page-mode.js";
import { editable } from "./project-editors.js";

const openLists = new Map();

export function attentionNoteButton(ctx, note, save = null) {
  const open = () => {
    const title = "Needs attention note";
    if (!save) {
      const dialog = node("dialog");
      const content = node("p", note(), "project-instruction-text");
      const actions = node("div", "", "ui-actions");
      actions.append(window.BSUI.button("Close", () => dialog.close()));
      window.BSConfirmation.frame(dialog, { title, content, actions });
      dialog.addEventListener("close", () => dialog.remove(), { once: true });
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

// Sources supply a description and a stable destination. The list and flags
// do not depend on how each source stores its records.
export function projectAttention(ctx, tree) {
  const state = ctx.client.state,
    placements = state.occurrences.filter(tree.active).map((row) => ({
      row,
      name: tree
        .path(row)
        .map((part) => part.name)
        .join(" / "),
    })),
    placementsByItem = new Map();
  for (const placement of placements)
    if (!placementsByItem.has(placement.row.item_id))
      placementsByItem.set(placement.row.item_id, placement);
  const entries = [
      ...logFlags(state, placementsByItem),
      ...placementFlags(placements),
    ],
    list = node("section", "", "project-attention-list"),
    buttons = new Map();
  list.id = "project-attention-list";
  list.setAttribute("aria-label", "Needs attention");
  let active = openLists.get(ctx.projectId) || null;
  function show(key) {
    active = key;
    if (key) openLists.set(ctx.projectId, key);
    else openLists.delete(ctx.projectId);
    for (const [id, { control }] of buttons)
      control.setAttribute("aria-expanded", String(id === key));
    list.hidden = !key;
    list.replaceChildren();
    if (!key) return;
    const current = buttons.get(key);
    list.append(node("h3", current?.title || "Needs attention"));
    const results = node("ul");
    for (const entry of current?.matches || []) {
      const row = node("li"),
        link = window.BSUI.button(
          entry.description,
          () =>
            ctx.navigate(
              ctx.projectId,
              entry.itemId || null,
              "part",
              current.occurrenceId || entry.occurrenceId || null,
              { attention: entry.target },
            ),
          { variant: "quiet", className: "project-attention-link" },
        );
      row.append(
        node("div", entry.context + " / " + entry.source, "muted"),
        link,
      );
      if (entry.title) row.append(node("div", entry.title, "muted"));
      results.append(row);
    }
    list.append(results);
    if (!results.children.length)
      list.append(node("p", "Nothing needs attention."));
  }
  function flag(key, title, matches, occurrenceId = null) {
    const control = window.BSUI.button(
      "⚐",
      () => show(active === key ? null : key),
      {
        variant: "quiet",
        small: true,
        className: "project-attention-flag",
      },
    );
    control.setAttribute("aria-label", title + " (" + matches.length + ")");
    control.setAttribute("aria-controls", list.id);
    control.title = title;
    buttons.set(key, { title, matches, occurrenceId, control });
    return control;
  }
  return {
    list,
    header: flag("all", "Needs attention", entries),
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
        ? flag("project", "Project details needs attention", matches)
        : null;
    },
    itemFlag(item, occurrence) {
      const matches = entries.filter((entry) =>
        entry.placementOnly
          ? entry.occurrenceId === occurrence.id
          : entry.itemId === item.id,
      );
      return matches.length
        ? flag(
            occurrence.id,
            item.name + " needs attention",
            matches,
            occurrence.id,
          )
        : null;
    },
    finish() {
      show(buttons.has(active) ? active : null);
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
