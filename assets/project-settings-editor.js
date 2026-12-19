import { projectNumber } from "./project-identity.js";
import { projectNameConfirmation } from "./project-name-confirmation.js";
import { projectDeletionSection } from "./project-delete.js";
import { automaticBackupSection } from "./project-backup-settings.js";
import { websiteSettings, ownerChoices } from "./website-settings-client.js";
import { editable } from "./project-editors.js";
import { node, field } from "./workshop-ui.js";
import { allocatePartNumber } from "./project-item-model.js";
import {
  normalizeOverview,
  projectCategories,
} from "./project-overview-model.js";

const settingsDrafts = new WeakMap();
export function projectSettings(ctx, { create = false, mount = null } = {}) {
  const newProjectId = create ? crypto.randomUUID() : null;
  const project = create
      ? {
          name: "",
          prefix: "NR",
          digits: 3,
          owner_name: websiteSettings().defaultOwner,
        }
      : ctx.client.state.project,
    draft = {
      name: project.name,
      prefix: project.prefix,
      digits: project.digits,
      owner_name: project.owner_name || "Ryan",
      category: normalizeOverview(project.overview || {}).category || "",
    };
  let saved = settingsDrafts.get(ctx.client);
  if (mount && saved?.projectId === ctx.projectId)
    Object.assign(draft, saved.draft);
  else saved = { projectId: ctx.projectId, draft, revision: project.revision };
  if (mount) settingsDrafts.set(ctx.client, { ...saved, draft });
  const editor = editable(
    ctx,
    create ? "New project" : "Project settings",
    create ? "Create project" : "Save settings",
    () => draft,
    async (data, token) => {
      if (create) {
        const projectId = newProjectId;
        await ctx.client.write(projectId, "", "POST", data, null);
        await ctx.navigate(projectId);
      } else {
        await ctx.client.write(ctx.projectId, "", "PATCH", data, token);
        settingsDrafts.delete(ctx.client);
      }
    },
    {
      mount,
      beforeSave: projectNameConfirmation(
        ctx,
        newProjectId || ctx.projectId,
        () => name.querySelector("input"),
        create ? null : project.name,
      ),
      initialRevision: mount
        ? saved.revision
        : (ctx.client.state?.project.revision ?? null),
    },
  );
  if (mount)
    editor.form.querySelectorAll("button").forEach((control) => {
      if (control.textContent === "Cancel")
        control.addEventListener(
          "click",
          () => settingsDrafts.delete(ctx.client),
          { capture: true },
        );
    });
  const preview = node("p", "", "muted"),
    reserved = create
      ? []
      : (ctx.client.state.part_numbers || ctx.client.state.items).map(
          (item) => item.part_number,
        ),
    updatePreview = () => {
      if (create) return;
      try {
        preview.textContent =
          "Next subassembly: " +
          allocatePartNumber(draft, reserved, true) +
          " · Next part: " +
          allocatePartNumber(draft, reserved) +
          ". Existing numbers stay unchanged.";
      } catch (error) {
        preview.textContent = error.message;
      }
    };
  preview.dataset.numberPreview = "";
  preview.setAttribute("aria-live", "polite");
  editor.fields.append(
    node(
      "p",
      create
        ? "Project number is assigned automatically when saved."
        : "Project number: " + projectNumber(project),
      "muted",
    ),
  );
  const name = field(
      "Project name",
      draft.name,
      (value) => (draft.name = value),
      { required: true },
    ),
    prefix = field("Number prefix", draft.prefix, (value) => {
      draft.prefix = value;
      updatePreview();
    }),
    digits = field(
      "Minimum digits",
      draft.digits,
      (value) => {
        draft.digits = value;
        updatePreview();
      },
      { type: "number" },
    );
  name.querySelector("input").maxLength = 180;
  prefix.querySelector("input").maxLength = 10;
  digits.querySelector("input").min = 1;
  digits.querySelector("input").max = 8;
  digits.querySelector("input").step = 1;
  editor.fields.append(
    name,
    node("p", "Project names can contain up to 180 characters.", "muted"),
    prefix,
    digits,
    ...(!create ? [preview] : []),
  );
  updatePreview();
  prefix.before(
    field(
      "Project category",
      draft.category,
      (value) => (draft.category = value),
      {
        options: ["", ...projectCategories].map((value) => ({
          value,
          label: value || "Uncategorized",
        })),
      },
    ),
    field(
      "Project owner",
      draft.owner_name,
      (value) => (draft.owner_name = value),
      {
        options: ownerChoices([draft.owner_name]).map((value) => ({
          value,
          label: value,
        })),
      },
    ),
  );
  if (!create)
    editor.fields.append(
      automaticBackupSection(ctx),
      projectDeletionSection(ctx, project),
    );
}
