import { button } from "./ui.js";
import {
  detailsFor,
  definitionFields,
  placementFields,
} from "./project-part-fields.js";
export { detailsFor };
import { controlledDraft } from "./part-release-status.js";
import { beginActivity } from "./activity-feedback.js";
import { featureVisibility } from "./feature-visibility.js";
import { guardAction } from "./action-guard.js";
import { focusCreatedInstruction } from "./project-instruction-state.js";
import { itemSupply, partSourceLabel } from "./project-sourcing.js";
import { workshopPartEditor } from "./project-workshop-editor.js";
import { libraryPicker } from "./project-library-picker.js";
import { placementBuild, reviewItemName } from "./project-library-choice.js";
import { projectNumberFields } from "./project-number-fields.js";
import {
  containerName,
  partLabel,
  recordLabels,
} from "./project-presentation.js";
import { itemTypeLabel } from "./system-labels.js";
import { projectTree, treeSelectionRoots } from "./project-tree-model.js";
import { partHistoryPrompt } from "./project-part-history.js";
import { partHelp } from "./part-help.js";
import { projectHelp } from "./project-help.js";
import { node, field, actions } from "./workshop-ui.js";
import {
  normalizeCustomItem,
  normalizeOccurrence,
  diffCustomItems,
  formatRevisionValue,
} from "./project-item-model.js";
import {
  recordPrompts,
  normalizeProjectRecord,
} from "./project-record-model.js";
import {
  instructionTree,
  recordTree,
  recordParentAllowed,
} from "./project-instruction-model.js";
import { recordAttachments } from "./project-record-attachments.js";
export const buildFor = (occ) =>
  normalizeOccurrence({
    quantity: occ.quantity,
    unit: occ.unit,
    build_status: occ.build_status,
    attention: !!occ.attention,
    attention_note: occ.attention_note,
    hidden: !!occ.hidden,
  });
export function editable(
  ctx,
  title,
  saveLabel,
  collect,
  save,
  {
    onCancel = null,
    confirmation = false,
    danger = false,
    check = null,
    beforeSave = null,
    review = null,
    mount = null,
    initialRevision = ctx.client.state?.project.revision ?? null,
  } = {},
) {
  const label = () =>
    typeof saveLabel === "function" ? saveLabel() : saveLabel;
  const dialog = ctx.dialog,
    form = node("form"),
    fields = node("div"),
    error = node("p", "", "error"),
    reviewArea = node("div"),
    saveButton = button(label(), () => form.requestSubmit(), {
      variant: danger ? "danger" : "primary",
    });
  error.setAttribute("role", "alert");
  let revision = initialRevision,
    busy = false,
    uploading = false;
  const close = () => {
    if (!busy && !uploading)
      if (onCancel) onCancel();
      else if (mount) void ctx.navigate(ctx.projectId);
      else dialog.close();
  };
  const cancel = button("Cancel", close),
    reload = button("Review newer changes", async () => {
      try {
        const state = await ctx.client.load(ctx.projectId);
        reviewArea.replaceChildren(
          node("h3", "Current saved version and your draft"),
        );
        if (review) reviewArea.append(review(state));
        else
          reviewArea.append(
            node(
              "p",
              "The project now uses a newer saved version. Review your fields before saving.",
            ),
          );
        const latest = state.project.revision;
        reviewArea.append(
          button("Use newer version after review", () => {
            revision = latest;
            error.textContent =
              "Your draft is retained. Save when your review is complete.";
            saveButton.textContent = "Save reviewed changes";
            reload.hidden = true;
            reviewArea.replaceChildren();
          }),
        );
      } catch (problem) {
        error.textContent = problem.message;
      }
    });
  reload.hidden = true;
  const scroll = node("div", "", "project-editor-scroll"),
    footer = actions(saveButton, cancel);
  footer.classList.add("project-editor-actions");
  scroll.append(fields, error, reload, reviewArea);
  form.append(scroll, footer);
  form.classList.add("project-editor-form", "ui-editor-fields");
  const guard = check ? guardAction(saveButton, fields, check) : null;
  if (guard)
    dialog.addEventListener("close", () => guard.dispose(), { once: true });
  function handleError(problem) {
    error.textContent = problem.message;
    if (problem.status === 401 && ctx.signIn)
      error.append(button("Log in again", () => ctx.signIn()));
    reload.hidden = problem.status !== 409;
    // Leave room above the action bar, including at fractional line heights.
    (reload.hidden ? error : reload).scrollIntoView({ block: "center" });
  }
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (busy || uploading || (guard && !guard.ready())) return;
    error.textContent = "";
    let finishActivity = () => {};
    try {
      let data = collect();
      busy = true;
      if (beforeSave) {
        const reviewed = await beforeSave(data);
        if (!reviewed) return;
        if (reviewed !== true) data = reviewed;
      }
      saveButton.disabled = true;
      saveButton.textContent = danger ? "Deleting…" : "Saving…";
      form.setAttribute("aria-busy", "true");
      finishActivity = beginActivity(scroll, danger ? "Deleting…" : "Saving…");
      cancel.disabled = true;
      await save(data, revision);
      if ((await ctx.refresh()) === false)
        throw Error(
          "Saved, but the part could not be reopened. Retry this same save.",
        );
      ctx.client.acknowledge?.(ctx.projectId);
      if (!mount) dialog.close();
    } catch (problem) {
      handleError(problem);
    } finally {
      finishActivity();
      busy = false;
      form.removeAttribute("aria-busy");
      saveButton.textContent = label();
      saveButton.disabled = uploading || (guard && !guard.ready());
      cancel.disabled = uploading;
    }
  };
  if (mount) {
    if (!dialog.open) dialog.replaceChildren();
    mount.replaceChildren(...(title ? [node("h2", title)] : []), form);
  } else {
    dialog.classList.remove("bs-confirmation", "workshop-import-dialog");
    dialog.removeAttribute("aria-labelledby");
    dialog.classList.add("project-editor-dialog");
    dialog.oncancel = (event) => {
      if (busy || uploading || onCancel) event.preventDefault();
      if (!busy && !uploading && onCancel) onCancel();
    };
    dialog.replaceChildren(node("h2", title), form);
    if (confirmation) {
      footer.replaceChildren(cancel, saveButton);
      window.BSConfirmation.frame(dialog, {
        title,
        content: scroll,
        actions: footer,
        form,
      });
    }
    dialog.setAttribute("aria-label", title);
    queueMicrotask(() => {
      dialog.showModal();
      if (confirmation) cancel.focus();
      else dialog.querySelector("input,textarea,select")?.focus();
    });
  }
  return {
    fields,
    form,
    saveButton,
    error,
    get revision() {
      return revision;
    },
    acceptOwnWrites(token = ctx.client.state.project.revision) {
      revision = token;
    },
    uploadBusy(value) {
      uploading = value;
      saveButton.disabled = busy || uploading || (guard && !guard.ready());
      cancel.disabled = busy || uploading;
    },
    handleError,
  };
}
function changeRows(changes) {
  const area = node("div");
  if (!changes.length) area.append(node("p", "No changes."));
  for (const change of changes)
    area.append(
      window.BSUI.fieldRow(
        change.label,
        formatRevisionValue(change.before) +
          " → " +
          formatRevisionValue(change.after),
      ).root,
    );
  return area;
}
export function duplicatePart(ctx, item, occurrence) {
  editItem(ctx, null, occurrence, {
    copyFrom: item,
    parentId: occurrence.parent_id,
  });
}

export function editItem(
  ctx,
  item = null,
  occurrence = null,
  { assembly = false, parentId = null, copyFrom = null } = {},
) {
  if (
    item &&
    ctx.client.state.libraryLinks?.some((link) => link.item_id === item.id)
  ) {
    if (ctx.partsView)
      return ctx.notify("Open the original item to edit its details.");
    const build = buildFor(occurrence);
    const editor = editable(
      ctx,
      "Edit placement",
      "Save",
      () => ({ build: normalizeOccurrence(build) }),
      (data, token) =>
        ctx.client.write(
          ctx.projectId,
          "/occurrences/" + occurrence.id,
          "PATCH",
          data,
          token,
        ),
    );
    editor.fields.append(
      node(
        "p",
        partLabel(item, item.name) +
          ". Edit the original item to change its engineering details.",
      ),
      placementFields(build, item).display,
    );
    return;
  }
  const original = item || copyFrom,
    before = original ? detailsFor(original) : null,
    details = before
      ? structuredClone(before)
      : {
          name: "",
          short_name: "",
          part_number: "",
          kind: "part",
          source: "custom",
          is_tool: false,
          ...(assembly ? { is_assembly: true } : {}),
          fields: { specs: [] },
        },
    build = item
      ? buildFor(occurrence)
      : normalizeOccurrence(
          copyFrom
            ? { quantity: occurrence.quantity, unit: occurrence.unit }
            : {},
        );
  const numbering = item
    ? null
    : projectNumberFields(ctx, { assembly, parentId });
  let reuseNumber = false;
  if (copyFrom) details.part_number = "";
  else if (!item && !assembly) details.fields.supply = "made";
  const placement = () => ({
    parentId,
    ...(parentId && { autoAssembly: true }),
    build: placementBuild(details, build),
  });
  const collect = () =>
    reuseNumber
      ? {
          ...placement(),
          sourceOccurrenceId: occurrence.id,
        }
      : {
          details: normalizeCustomItem(
            item ? details : { ...details, part_number: numbering.number() },
          ),
          ...(item
            ? {
                occurrenceId: occurrence.id,
                ...(!ctx.partsView && {
                  build: placementBuild(details, build, occurrence),
                }),
              }
            : { ...placement(), ...numbering.choice() }),
        };
  const submitLabel = () => (reuseNumber ? "Add placement" : "Add part");
  const editor = editable(
    ctx,
    item ? "Edit part details" : assembly ? "Add subassembly" : "New part",
    item ? "Save" : assembly ? "Add subassembly" : submitLabel,
    collect,
    async (data, token) => {
      await ctx.client.write(
        ctx.projectId,
        data.sourcePartId || data.sourceProjectId
          ? "/library-items"
          : item
            ? "/items/" + item.id
            : copyFrom
              ? "/items/" +
                copyFrom.id +
                (reuseNumber ? "/placements" : "/duplicate")
              : "/items",
        item ? "PATCH" : "POST",
        data,
        token,
      );
    },
    {
      beforeSave: (data) => reviewItemName(ctx, data, item),
      review: (state) => {
        numbering?.refresh();
        if (!original)
          return node("p", "Review the new part fields before saving.");
        const current = state.items.find((row) => row.id === original.id);
        return current
          ? changeRows(diffCustomItems(detailsFor(current), details))
          : node(
              "p",
              "This item is archived. Cancel and inspect History → Archive.",
            );
      },
    },
  );

  editor.saveButton.title = item
    ? partHelp.save
    : "Save this new part to the assembly.";
  const selection =
    original &&
    ctx.client.state.selections?.find((row) => row.id === original.id);
  const importRow = node("div", "", "field-row");
  const importAction = (label, open) => {
    const trigger = button(label, () => {
      const children = [...ctx.dialog.childNodes],
        cancel = ctx.dialog.oncancel,
        title = ctx.dialog.getAttribute("aria-label");
      open(ctx, {
        parentId,
        assembly,
        initial: {
          name: details.name || details.short_name,
          purpose: details.fields.purpose || "",
          build: structuredClone(build),
          numbering: numbering?.draft(),
        },
        onCancel: () => {
          ctx.dialog.classList.remove("workshop-import-dialog");
          ctx.dialog.replaceChildren(...children);
          ctx.dialog.setAttribute("aria-label", title);
          ctx.dialog.oncancel = cancel;
          trigger.focus();
        },
      });
    });
    return trigger;
  };
  const fromWorkshop = importAction("Import from catalog", workshopPartEditor);
  if (!original) {
    fromWorkshop.title =
      "Reuse a linked item or import a separate copy with catalog details.";
    importRow.append(
      node("span"),
      actions(importAction("Use existing item", libraryPicker), fromWorkshop),
    );
  }
  const placementControls =
    item && ctx.partsView ? null : placementFields(build, details);
  const {
    container,
    part,
    purchase,
    identityFields,
    detailFields,
    updateSource,
  } = definitionFields(details, {
    selection,
    numbering,
    copyFrom,
    importRow: !original && importRow,
    fromWorkshop,
    placementControls,
    parent:
      !item &&
      parentPicker(ctx, parentId, (value) => {
        parentId = value;
        numbering.refresh(value);
      }),
  });
  if (copyFrom) {
    const sharedField = (title, value) => {
      const { root, body } = window.BSUI.fieldRow(title, value);
      root.classList.add("field-row", "project-duplicate-readonly");
      body.classList.add("field");
      return root;
    };
    const options = node("div", "", "project-duplicate-options"),
      explanation = node("p", "", "project-duplicate-note"),
      sharedIdentity = node("div"),
      sharedDetails = sharedField("Part Name (Specific)", copyFrom.name);
    options.setAttribute("role", "group");
    options.setAttribute("aria-label", "Part number choice");
    explanation.setAttribute("aria-live", "polite");
    sharedIdentity.append(sharedField("Item type", itemTypeLabel(copyFrom)));
    if (copyFrom.kind === "part")
      sharedIdentity.append(
        sharedField(
          "Part source",
          partSourceLabel(
            {
              ...before.fields,
              supply: itemSupply(copyFrom, selection),
            },
            featureVisibility().purchasing,
          ),
        ),
      );
    sharedIdentity.append(
      sharedField("Part Name (Generic)", containerName(copyFrom)),
      sharedField("Part number", copyFrom.part_number),
    );
    part.append(sharedDetails);
    container.append(sharedIdentity);
    const selectNumberMode = (reuse) => {
      reuseNumber = reuse;
      explanation.textContent = reuse
        ? "Add another placement with the same shared part details."
        : "Create an independent part with editable details copied from " +
          copyFrom.part_number +
          ".";
      for (const group of [identityFields, detailFields]) {
        group.disabled = reuse;
        group.hidden = reuse;
      }
      numbering.root.hidden = reuse;
      sharedIdentity.hidden = !reuse;
      sharedDetails.hidden = !reuse;
      updateSource(reuse);
      editor.saveButton.textContent = submitLabel();
      editor.saveButton.title = reuse
        ? "Add another placement."
        : "Save this new part to the assembly.";
    };
    for (const [reuse, label] of [
      [true, "Reuse Part Number (" + copyFrom.part_number + ")"],
      [false, "Assign a new number"],
    ]) {
      const choice = node("label", "", "project-duplicate-option"),
        radio = node("input");
      radio.type = "radio";
      radio.name = "part-number-mode";
      radio.checked = !reuse;
      radio.addEventListener("change", () => selectNumberMode(reuse));
      choice.append(radio, document.createTextNode(label));
      options.append(choice);
    }
    editor.fields.append(
      node(
        "p",
        "Duplicating " + copyFrom.part_number,
        "project-duplicate-note",
      ),
      options,
      explanation,
    );
    selectNumberMode(false);
  }
  editor.fields.append(container, part, purchase);
  if (placementControls) editor.fields.append(placementControls.display);
  if (item && !controlledDraft(ctx, item)) {
    const revision = button("Save as revision", async () => {
      try {
        if (!editor.form.reportValidity()) return;
        const changes = await reviewItemName(ctx, collect(), item);
        if (!changes) return;
        partHistoryPrompt(ctx, item, revision, {
          changes,
          expectedRevision: editor.revision,
          onOwnUpload: (token) => editor.acceptOwnWrites(token),
          onComplete: () => ctx.dialog.close(),
        });
      } catch (problem) {
        editor.error.textContent = problem.message;
      }
    });
    revision.title = partHelp.saveAsRevision;
    editor.saveButton.after(revision);
  }
}
export function editRecord(
  ctx,
  { record = null, stepId = null, parentRecordId = null } = {},
) {
  let draft = record
    ? {
        type: record.type,
        title: record.title,
        fields: structuredClone(record.fields),
        event_date: record.event_date,
        fileIds: ctx.client.state.file_links
          .filter((link) => link.record_id === record.id && link.active)
          .map((link) => link.file_id),
      }
    : { type: "test", title: "", fields: {}, event_date: null, fileIds: [] };
  parentRecordId = record?.parent_record_id || parentRecordId;
  stepId = record?.step_id || stepId;
  const promptArea = node("div"),
    attachments = node("div"),
    render = () => {
      promptArea.replaceChildren();
      for (const [key, title] of Object.entries(recordPrompts[draft.type])) {
        const label =
          key === "resolution" && draft.fields.did_fix
            ? draft.fields.did_fix === "no"
              ? "Why?"
              : "How?"
            : title;
        promptArea.append(
          field(
            label,
            draft.fields[key] || "",
            (value) => (draft.fields[key] = value),
            { type: "textarea" },
          ),
        );
      }
      if (draft.type === "problem")
        promptArea.append(
          field(
            "Did you fix it?",
            draft.fields.did_fix || "",
            (value) => {
              const previous = draft.fields.did_fix;
              if (previous && value && (value === "no") !== (previous === "no"))
                draft.fields.resolution = "";
              if (value) draft.fields.did_fix = value;
              else delete draft.fields.did_fix;
              render();
            },
            {
              options: [
                { value: "", label: "Not recorded" },
                { value: "yes", label: "Yes" },
                { value: "no", label: "No" },
                { value: "maybe", label: "Maybe" },
              ],
            },
          ),
        );
      attachments.replaceChildren(recordAttachments(ctx, draft, editor));
    };
  const editor = editable(
    ctx,
    record ? "Edit entry" : "Add entry",
    "Save entry",
    () => ({
      record: normalizeProjectRecord(draft),
      parentRecordId,
      occurrenceId: ctx.occurrenceId || undefined,
      ...(stepId ? { stepId } : {}),
    }),
    async (data, token) =>
      ctx.client.write(
        ctx.projectId,
        record ? "/records/" + record.id : "/items/" + ctx.itemId + "/records",
        record ? "PATCH" : "POST",
        data,
        token,
      ),
    {
      review: (state) => {
        const current = state.records.find((row) => row.id === record?.id);
        return node(
          "p",
          JSON.stringify({ saved: current || "New record", draft }, null, 2),
          "project-instruction-text",
        );
      },
    },
  );
  editor.fields.append(
    node("p", projectHelp.changeRecord),
    field(
      "Entry type",
      draft.fields.category === "photos" ? "photos" : draft.type,
      (value) => {
        draft.type = value === "photos" ? "note" : value;
        draft.fields = value === "photos" ? { category: "photos" } : {};
        render();
      },
      {
        options: [
          ...Object.entries(recordLabels).map(([value, label]) => ({
            value,
            label,
          })),
          { value: "photos", label: "Photos" },
        ],
      },
    ),
    field("Title (optional)", draft.title, (value) => (draft.title = value)),
    promptArea,
    attachments,
  );
  if (stepId) {
    const records = ctx.client.state.records.filter(
        (row) => row.step_id === stepId,
      ),
      tree = recordTree(records),
      excluded = new Set(record ? tree.descendants(record.id) : []);
    editor.fields.append(
      field(
        "Parent entry",
        parentRecordId || "",
        (value) => (parentRecordId = value || null),
        {
          options: [
            { value: "", label: "Top-level entry" },
            ...records
              .filter(
                (row) =>
                  !excluded.has(row.id) &&
                  (row.id === record?.parent_record_id ||
                    recordParentAllowed(records, record, row.id)),
              )
              .map((row) => ({ value: row.id, label: row.title })),
          ],
        },
      ),
    );
  }
  render();
}
export function editStep(
  ctx,
  step = null,
  { parentId = null, isGroup = false } = {},
) {
  const draft = {
      title: step?.title || "",
      body: step?.body || "",
      parentId: step?.parent_id || parentId,
      ...(!step ? { isGroup } : {}),
    },
    tree = instructionTree(
      ctx.client.state.steps.filter((row) => row.item_id === ctx.itemId),
    ),
    excluded = new Set(step ? tree.subtree(step.id).map((row) => row.id) : []),
    editor = editable(
      ctx,
      step ? "Edit step" : isGroup ? "Add instruction group" : "Add step",
      "Save step",
      () => ({ ...draft }),
      async (data, token) => {
        const result = await ctx.client.write(
          ctx.projectId,
          step ? "/steps/" + step.id : "/items/" + ctx.itemId + "/steps",
          step ? "PATCH" : "POST",
          data,
          token,
        );
        if (!step)
          focusCreatedInstruction(ctx.projectId, ctx.itemId, result.stepId);
        return result;
      },
      {
        review: (state) => {
          const current = state.steps.find((row) => row.id === step?.id);
          return node(
            "p",
            JSON.stringify(
              { saved: current || "New instruction", draft },
              null,
              2,
            ),
            "project-instruction-text",
          );
        },
      },
    );
  editor.fields.append(
    field("Step title", draft.title, (value) => (draft.title = value), {
      required: true,
    }),
    field("Instructions", draft.body, (value) => (draft.body = value), {
      type: "textarea",
    }),
  );
  editor.fields.append(
    field(
      "Instruction group",
      draft.parentId || "",
      (value) => (draft.parentId = value || null),
      {
        options: [
          { value: "", label: "No group" },
          ...[...tree.byId.values()]
            .filter(
              (row) =>
                row.is_group && tree.active(row) && !excluded.has(row.id),
            )
            .map((row) => ({ value: row.id, label: row.title })),
        ],
      },
    ),
  );
  editor.saveButton.title =
    "Overwrite this working instruction without creating a revision.";
  if (step) {
    const revision = button("Save with dated copy", () => {
      if (!editor.form.reportValidity()) return;
      if (
        draft.title.trim() === step.title &&
        draft.body.trim() === step.body &&
        draft.parentId === step.parent_id
      ) {
        editor.error.textContent =
          "No instruction changes to save. Use Save dated copy in Instruction history to save the current instruction.";
        return;
      }
      const item = ctx.client.state.items.find((row) => row.id === ctx.itemId);
      partHistoryPrompt(ctx, item, revision, {
        scope: step,
        path: "/steps/" + step.id + "/revisions",
        changes: { ...draft },
        expectedRevision: editor.revision,
        onOwnUpload: (token) => editor.acceptOwnWrites(token),
        onComplete: () => ctx.dialog.close(),
      });
    });
    revision.title =
      "Keep a dated copy of the saved instruction, then save these edits.";
    editor.saveButton.after(revision);
  }
}
export function retireInstruction(ctx, step) {
  let reason = "";
  const editor = editable(
    ctx,
    "Archive step",
    "Archive step",
    () => ({ reason }),
    (data, token) =>
      ctx.client.write(
        ctx.projectId,
        "/steps/" + step.id + "/retire",
        "POST",
        data,
        token,
      ),
    { confirmation: true },
  );
  editor.fields.append(
    node(
      "p",
      'Archive "' +
        step.title +
        '"' +
        (step.is_group ? " and its nested instructions" : "") +
        "? Its records, files and revisions remain available.",
    ),
    field("Archive reason (optional)", reason, (value) => (reason = value), {
      type: "textarea",
    }),
  );
}
export function confirmAction(ctx, title, message, label, save) {
  const editor = editable(
    ctx,
    title,
    label,
    () => ({}),
    (data, token) => save(token),
    { confirmation: true },
  );
  editor.fields.append(node("p", message));
}

export function parentPicker(ctx, value, change, excluded = []) {
  const state = ctx.client.state,
    tree = projectTree(state.items, state.occurrences);
  // A Parts workspace can hold unrelated originals. Keep the requested
  // parent fixed there, so the user cannot accidentally add a second root.
  const fixed =
    (ctx.partsView || ctx.client.state.librarySpace) &&
    value &&
    !excluded.length;
  const control = field(
    "Parent subassembly",
    value || "",
    (value) => change(value || null),
    {
      options: [
        { value: "", label: state.project.name },
        ...state.occurrences
          .filter(
            (row) =>
              tree.active(row) &&
              (tree.definitions.get(row.item_id).is_assembly ||
                (row.id === value &&
                  tree.definitions.get(row.item_id).kind === "part")) &&
              !excluded.includes(row.id),
          )
          .map((row) => ({
            value: row.id,
            label: tree
              .path(row)
              .map((part) => part.name)
              .join(" / "),
          })),
      ],
    },
  );
  if (fixed) control.querySelector("select").disabled = true;
  return control;
}
// Phone and keyboard users choose the same gap as a drag between rows.
// Rebuild choices on every parent change so a stale sibling cannot follow
// the selection to a different assembly.
export function positionPicker(tree, ids, allowed = null) {
  const host = node("div"),
    moving = treeSelectionRoots(tree, ids),
    selected = new Set(ids);
  let beforeId;
  function useParent(parentId) {
    const siblings = (tree.children.get(parentId) || []).filter(
      (row) =>
        tree.active(row) &&
        !selected.has(row.id) &&
        (!allowed || allowed.has(row.id)),
    );
    const keep = moving.every((row) => (row.parent_id || null) === parentId);
    beforeId = keep ? undefined : null;
    const options = siblings.map((row, index) => ({
      value: row.id,
      label:
        "Before " +
        partLabel(tree.definitions.get(row.item_id)) +
        " · " +
        (index + 1),
    }));
    options.push({ value: "", label: "At the end" });
    if (keep)
      options.unshift({ value: "current", label: "Keep current position" });
    host.hidden = !siblings.length;
    host.replaceChildren(
      field(
        "Position",
        keep ? "current" : "",
        (value) => {
          beforeId = value === "current" ? undefined : value || null;
        },
        { options },
      ),
    );
  }
  return {
    host,
    useParent,
    selection: () => (beforeId === undefined ? {} : { beforeId }),
  };
}

export function moveSelectedPlacements(ctx, ids) {
  const state = ctx.client.state,
    tree = projectTree(state.items, state.occurrences),
    selected = new Set(ids),
    position = positionPicker(tree, ids),
    excluded = state.occurrences
      .filter((row) => tree.path(row).some((entry) => selected.has(entry.id)))
      .map((row) => row.id);
  let parentId = null;
  const editor = editable(
    ctx,
    "Move selected items",
    "Move items",
    () => ({ ids, parentId, ...position.selection() }),
    async (data, revision) => {
      const result = await ctx.client.write(
        ctx.projectId,
        "/occurrences/move",
        "POST",
        data,
        revision,
      );
      ctx.notify(
        result.moved
          ? "Moved " +
              result.moved +
              (result.moved === 1 ? " item." : " items.")
          : "The selected items are already there.",
      );
    },
  );
  const destination = parentPicker(
    ctx,
    parentId,
    (value) => {
      parentId = value;
      position.useParent(parentId);
      editor.saveButton.disabled = false;
    },
    excluded,
  );
  const select = destination.querySelector("select"),
    prompt = node("option", "Choose a destination");
  prompt.value = "destination";
  prompt.disabled = true;
  select.prepend(prompt);
  select.value = prompt.value;
  editor.saveButton.disabled = true;
  editor.fields.append(
    node("p", "Selected subassemblies move with their contents."),
    destination,
    position.host,
  );
}
export function placementEditor(
  ctx,
  { occurrence = null, parentId = null } = {},
) {
  if (!occurrence) return libraryPicker(ctx, { parentId });
  const state = ctx.client.state,
    tree = projectTree(state.items, state.occurrences),
    draft = {
      parentId: occurrence.parent_id || parentId,
      build: buildFor(occurrence),
    };
  const software = tree.definitions.get(occurrence.item_id).kind === "code";
  const position = positionPicker(tree, [occurrence.id]);
  position.useParent(draft.parentId);
  const editor = editable(
    ctx,
    "Move placement",
    "Save location",
    () => ({ ...draft, ...position.selection() }),
    (data, token) =>
      ctx.client.write(
        ctx.projectId,
        "/occurrences/" + occurrence.id,
        "PATCH",
        data,
        token,
      ),
  );
  editor.fields.append(
    node(
      "p",
      software
        ? "Each placement has its own location and build status."
        : "Placements of the same part share engineering details. Each placement has its own quantity, location and build status.",
    ),
    parentPicker(
      ctx,
      draft.parentId,
      (value) => {
        draft.parentId = value;
        position.useParent(value);
      },
      state.occurrences
        .filter((row) =>
          tree.path(row).some((entry) => entry.id === occurrence.id),
        )
        .map((row) => row.id),
    ),
    position.host,
  );
  if (!software)
    editor.fields.append(
      field(
        "Quantity",
        draft.build.quantity,
        (value) => (draft.build.quantity = value),
        { type: "number" },
      ),
    );
}
