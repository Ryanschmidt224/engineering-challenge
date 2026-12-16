import { isItemLogEntry } from "./project-record-model.js";
import { normalizeOverview } from "./project-overview-model.js";
import { projectTree } from "./project-tree-model.js";
import { itemSupply } from "./project-sourcing.js";
import { partLabel } from "./project-presentation.js";
import { field, node } from "./workshop-ui.js";
import { readControl } from "./part-page-mode.js";
import { confirmAction, editable } from "./project-editors.js";
import { attentionFlag } from "./attention-ui.js";
import {
  attentionSections,
  fieldAttentionTarget,
} from "./field-attention-model.js";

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

function logFlags(state, overview, placementsByItem) {
  const entries = overview.milestones
    .filter((entry) => entry.attention)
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
function placementContext(tree, row) {
  const path = tree.path(row);
  const part = path.pop();
  return [...path.map(({ name }) => name), partLabel(part, part.name)].join(
    " / ",
  );
}

const overviewCache = new WeakMap();
const entryCache = new WeakMap();
function attentionOverview(state) {
  const raw = state.project.overview;
  const cached = overviewCache.get(state);
  if (cached?.raw === raw && cached) return cached.overview;
  const overview = normalizeOverview(raw || {});
  overviewCache.set(state, { raw, overview });
  return overview;
}

function attentionEntries(state, tree) {
  const cached = entryCache.get(state);
  if (cached?.revision === state.project.revision && cached)
    return cached.entries;
  tree ||= projectTree(state.items, state.occurrences);
  const overview = attentionOverview(state),
    placements = state.occurrences.filter(tree.active).map((row) => ({
      row,
      name: placementContext(tree, row),
    })),
    placementsByItem = new Map();
  for (const placement of placements)
    if (!placementsByItem.has(placement.row.item_id))
      placementsByItem.set(placement.row.item_id, placement);
  const fields = (overview.fieldAttention || []).flatMap((entry) => {
    const placement = entry.itemId ? placementsByItem.get(entry.itemId) : null;
    if (
      (entry.itemId && !placement) ||
      !fieldStillExists(state, overview, entry)
    )
      return [];
    return [
      {
        ...entry,
        target: fieldAttentionTarget(entry.itemId, entry.section, entry.field),
        occurrenceId: placement?.row.id,
        source: attentionSections[entry.section],
        description: entry.note,
        context: placement?.name || "",
      },
    ];
  });
  const entries = [
    ...logFlags(state, overview, placementsByItem),
    ...fields,
    ...placementFlags(placements),
  ];
  entryCache.set(state, { revision: state.project.revision, entries });
  return entries;
}

function fieldStillExists(state, overview, { itemId, section, field }) {
  const colon = field.indexOf(":");
  const kind = field.slice(0, colon);
  const id = field.slice(colon + 1);
  const item = itemId ? state.items.find((row) => row.id === itemId) : null;
  switch (kind) {
    case "spec":
      return item?.fields.specs?.some((record) => record.field_id === id);
    case "op":
      return (
        item &&
        itemSupply(
          item,
          state.selections.find((row) => row.id === itemId),
        ) === "made" &&
        item.fields.manufacturing?.operations?.some(
          (record) => record.id === id,
        )
      );
    case "step":
      return state.steps.some(
        (record) =>
          record.item_id === itemId && record.id === id && !record.retired_at,
      );
    case "instruction-entry":
      return state.records.some(
        (record) =>
          record.id === id &&
          record.item_id === itemId &&
          state.steps.some(
            (step) => step.id === record.step_id && !step.retired_at,
          ),
      );
    case "upload":
      return state.file_links.some(
        (record) =>
          record.item_id === itemId &&
          record.file_id === id &&
          record.active &&
          record.role === "engineering",
      );
    case "cad":
      return (
        section === "summary-cad-files"
          ? overview.cadLinks
          : item?.fields.cad_links
      )?.some((record) => record.id === id);
    case "drawing":
    case "photo":
      return state.media.some(
        (record) =>
          record.id === id &&
          record.active &&
          (record.item_id || null) === itemId,
      );
    case "note":
      return overview.notes.some((record) => record.id === id);
    default:
      return true;
  }
}

function showNotes(matches, openEntry, contextFor = (entry) => entry.context) {
  const { dialog, content, actions } = attentionDialog("Needs attention");
  const multiple = matches.length > 1;
  const results = node("ul", "", "project-attention-results");
  if (multiple) content.append(results);
  if (!matches.length) content.append(node("p", "Nothing needs attention."));
  for (const entry of matches) {
    const row = multiple ? node("li") : content;
    const context = contextFor(entry);
    row.append(
      node(
        "p",
        [context, entry.source, entry.title].filter(Boolean).join(" / "),
        "muted",
      ),
      node("p", entry.description),
    );
    const open = window.BSUI.button(
      entry.placementOnly
        ? "Open build status"
        : entry.section
          ? "Open flagged field"
          : "Open log entry",
      () => {
        dialog.close();
        return openEntry(entry);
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

function flagButton(label, open, { active = true, edit = false } = {}) {
  const control = window.BSUI.button(
    "",
    (event) => {
      event.preventDefault();
      event.stopPropagation();
      return open();
    },
    {
      variant: "quiet",
      small: true,
      className: "project-attention-flag",
    },
  );
  const icon = attentionFlag({ decorative: true });
  icon.toggleAttribute("data-inactive", !active);
  control.append(icon);
  control.setAttribute("aria-label", label);
  control.setAttribute("aria-haspopup", "dialog");
  control.title = label;
  if (edit) control.dataset.pageEdit = "";
  else readControl(control);
  return control;
}

export function projectAttention(ctx, tree) {
  const entries = attentionEntries(ctx.client.state, tree);
  function flag(title, matches, occurrence) {
    return flagButton(title + " (" + matches.length + ")", () =>
      showNotes(
        matches,
        (entry) =>
          ctx.navigate(
            ctx.projectId,
            entry.itemId || null,
            "part",
            occurrence?.id || entry.occurrenceId || null,
            { attention: entry.target },
          ),
        occurrence ? () => placementContext(tree, occurrence) : undefined,
      ),
    );
  }
  return {
    header: entries.length ? flag("Needs attention", entries) : null,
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

// A section or page header summarizes notes. Its button never edits a flag.
export function attentionSummary(
  ctx,
  label,
  { section, logsOnly = false } = {},
) {
  const state = ctx.client.state;
  const entries = attentionEntries(state).filter(
    (entry) =>
      (entry.itemId || null) === (ctx.itemId || null) &&
      (!entry.placementOnly || entry.occurrenceId === ctx.occurrenceId) &&
      (!section || section === entry.section) &&
      (!logsOnly || entry.target.startsWith("build-test:")),
  );
  return entries.length
    ? flagButton(label + " needs attention (" + entries.length + ")", () =>
        showNotes(entries, (entry) =>
          revealProjectAttention(
            document.querySelector("[data-project-content]") || document,
            entry.target,
          ),
        ),
      )
    : null;
}

export function mountAttentionSummary(
  ctx,
  section,
  { logsOnly = false, prepare } = {},
) {
  const key = section.root.dataset.section;
  if (!logsOnly) {
    section.root.dataset.attentionGroup = fieldAttentionTarget(ctx.itemId, key);
    section.root.bsRevealAttention = prepare;
    section.root.tabIndex = -1;
  }
  const flag = attentionSummary(
    ctx,
    section.title.textContent,
    logsOnly ? { logsOnly } : { section: key },
  );
  if (flag) section.aside.append(flag);
}

export function attentionEntryControl(
  ctx,
  { title, note, active = !!note, save, target, maxLength = 500 },
) {
  const context = {
    ...ctx,
    async refresh() {
      const result = await ctx.refresh();
      if (result !== false)
        requestAnimationFrame(() => revealProjectAttention(document, target));
      return result;
    },
  };
  function edit() {
    let value = note;
    const editor = editable(
      context,
      active ? "Edit attention note" : "Flag for attention",
      "Save note",
      () => {
        const text = value.trim();
        if (!text) throw Error("Describe what needs attention.");
        return text;
      },
      save,
    );
    editor.fields.append(node("p", title, "muted"));
    const input = field("Note", value, (text) => (value = text), {
      type: "textarea",
      required: true,
    });
    input.querySelector("textarea").maxLength = maxLength;
    editor.fields.append(input);
  }
  return flagButton(
    active
      ? "View attention note for " + title
      : "Flag " + title + " for attention",
    () => {
      if (!active) return edit();
      const { dialog, content, actions } = attentionDialog("Needs attention");
      content.append(
        node("p", title, "muted"),
        node("p", note || "No note recorded.", "project-instruction-text"),
      );
      actions.prepend(
        window.BSUI.button(
          "Clear flag",
          () => {
            dialog.close();
            confirmAction(context, "Clear flag", title, "Clear flag", (token) =>
              save("", token),
            );
          },
          { variant: "quiet" },
        ),
      );
      actions.append(
        window.BSUI.button(
          "Edit note",
          () => {
            dialog.close();
            edit();
          },
          { variant: "primary" },
        ),
      );
      document.body.append(dialog);
      dialog.showModal();
    },
    { active, edit: true },
  );
}

export function flagField(ctx, section, key, title, target, mount = target) {
  const itemId = ctx.itemId || null;
  const fieldKey = markFieldTarget(ctx, section, key, target);
  const overview = attentionOverview(ctx.client.state);
  const entry = (overview.fieldAttention || []).find(
    (row) =>
      row.itemId === itemId && row.section === section && row.field === key,
  );
  mount.append(
    attentionEntryControl(ctx, {
      title,
      note: entry?.note || "",
      target: fieldKey,
      save: (note, revision) =>
        ctx.client.write(
          ctx.projectId,
          "/overview",
          "PATCH",
          {
            action: "field-attention",
            target: { itemId, section, field: key, title },
            note,
          },
          revision,
        ),
    }),
  );
  return target;
}

export function markFieldTarget(ctx, section, key, target) {
  const id = fieldAttentionTarget(ctx.itemId, section, key);
  target.dataset.attentionTarget = id;
  target.tabIndex = -1;
  target.classList.add("project-attention-focus");
  return id;
}

export function revealProjectAttention(root, target) {
  if (!target) return;
  const field = target.startsWith("field:") ? target.split(":") : null;
  const group =
    field &&
    root.querySelector(
      '[data-attention-group="' +
        CSS.escape(field.slice(0, 3).join(":")) +
        '"]',
    );
  if (group) {
    for (
      let parent = group;
      parent && parent !== root;
      parent = parent.parentElement
    )
      if (parent.tagName === "DETAILS") parent.open = true;
    group.bsRevealAttention?.(field.slice(3).join(":"));
  }
  const candidates = [
    ...root.querySelectorAll(
      '[data-attention-target="' + CSS.escape(target) + '"]',
    ),
  ];
  const entry =
    candidates.find((node) => node.getClientRects().length) ||
    candidates.find((node) => node.closest("details:not([open])")) ||
    group;
  if (!entry) return;
  for (
    let parent = entry;
    parent && parent !== root;
    parent = parent.parentElement
  )
    if (parent.tagName === "DETAILS") parent.open = true;
  const destination = entry.getClientRects().length ? entry : group || entry;
  destination.focus({ preventScroll: true });
  destination.scrollIntoView({ block: "nearest" });
}
