import { featureVisibility } from "./feature-visibility.js";
import { projectNumber } from "./project-identity.js";
import { customPrefixError } from "./project-numbering.js";
import { projectNameConfirmation } from "./project-name-confirmation.js";
import { projectArchiveSection } from "./project-archive.js";
import { projectDeletionSection } from "./project-delete.js";
import { projectRenumberSection } from "./project-renumber.js";
import { duplicatePartSection } from "./project-duplicate-parts.js";
import { automaticBackupSection } from "./project-backup-settings.js";
import { websiteSettings, ownerChoices } from "./website-settings-client.js";
import { editable } from "./project-editors.js";
import { node, field, checkbox } from "./workshop-ui.js";
import { allocatePartNumber } from "./project-item-model.js";
import {
  normalizeOverview,
  projectCategories,
} from "./project-overview-model.js";

const settingsDrafts = new WeakMap();
export function projectSettings(ctx, { create = false, mount = null } = {}) {
  const projectId = create ? crypto.randomUUID() : ctx.projectId;
  const project = create
      ? {
          name: "",
          prefix: "",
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
  const original = { ...draft };
  let saved = settingsDrafts.get(ctx.client);
  if (mount && saved?.projectId === ctx.projectId)
    Object.assign(draft, saved.draft);
  else saved = { projectId: ctx.projectId, draft, revision: project.revision };
  if (mount) settingsDrafts.set(ctx.client, { ...saved, draft });
  let automaticPrefix = create;
  const confirmName = projectNameConfirmation(
    ctx,
    projectId,
    () => name.querySelector("input"),
    create ? null : project.name,
  );
  const checkPrefix = (value) =>
    !automaticPrefix && (create || value !== project.prefix);
  let directory;
  const projects = () =>
    (directory ??= ctx.client.request("").then(
      (result) => result.projects,
      () => {
        directory = null;
        return null;
      },
    ));
  const editor = editable(
    ctx,
    create ? "New workspace" : "Workspace settings",
    create ? "Create workspace" : "Save settings",
    () => {
      const { prefix, ...data } = draft;
      const owner = websiteSettings().ownerPeople?.find(
        (person) => person.name === draft.owner_name,
      );
      if (!featureVisibility().team) delete data.owner_name;
      else if (owner) data.ownerPersonId = owner.id;
      if (create) data.automaticPrefix = automaticPrefix;
      if (!automaticPrefix)
        data.prefix = checkPrefix(prefix) ? prefix.trim() : prefix;
      return data;
    },
    async (data, token) => {
      if (create) {
        await ctx.client.write(projectId, "", "POST", data, null);
        await ctx.navigate(projectId);
      } else {
        await ctx.client.write(ctx.projectId, "", "PATCH", data, token);
        settingsDrafts.delete(ctx.client);
      }
    },
    {
      mount,
      beforeSave: async (data) => {
        if (checkPrefix(data.prefix)) {
          const error = customPrefixError(
            data.prefix,
            (await projects()) || [],
            projectId,
          );
          if (error) {
            prefixInput.focus();
            throw Error(error);
          }
        }
        return confirmName(data);
      },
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
      if (create) {
        const width = draft.digits;
        const example = automaticPrefix ? "P1012-" : draft.prefix.trim();
        const suffix = (n) => String(n).padStart(width, "0");
        const firstPart = 10 ** (width - 1);
        preview.textContent = [
          "Example",
          "Main assembly " + example + suffix(0),
          "Subassemblies " + example + suffix(1) + "–" + suffix(firstPart - 1),
          "Parts " + example + firstPart + "+",
        ].join(" · ");
        return;
      }
      try {
        preview.textContent =
          "Next subassembly: " +
          allocatePartNumber(
            { ...draft, overview: project.overview },
            reserved,
            true,
          ) +
          " · Next part: " +
          allocatePartNumber(
            { ...draft, overview: project.overview },
            reserved,
          ) +
          ". Existing numbers stay unchanged.";
      } catch (error) {
        preview.textContent = error.message;
      }
    };
  preview.dataset.numberPreview = "";
  preview.setAttribute("aria-live", "polite");
  const ownerUnavailable = websiteSettings().ownerPeople?.length === 0;
  const ownerField = field(
    "Project owner",
    create && ownerUnavailable ? "" : draft.owner_name,
    (value) => (draft.owner_name = value),
    {
      options: ownerUnavailable
        ? [
            {
              value: create ? "" : draft.owner_name,
              label: create ? "No active owner" : draft.owner_name,
            },
          ]
        : ownerChoices([draft.owner_name]).map((value) => ({
            value,
            label: value,
          })),
    },
  );
  if (featureVisibility().team && ownerUnavailable) {
    ownerField.querySelector("select").disabled = true;
    ownerField.append(
      node(
        "p",
        "Add a person with a name up to 80 characters in Website settings.",
        "muted",
      ),
    );
    if (create) editor.saveButton.disabled = true;
  }
  editor.fields.append(
    node(
      "p",
      create
        ? "The project number assigned on save is the default prefix for new parts and assemblies."
        : "Project number: " + projectNumber(project),
      "muted",
    ),
  );
  const name = field(
      "Workspace name",
      draft.name,
      (value) => (draft.name = value),
      { required: true },
    ),
    prefix = field("Number prefix", draft.prefix, (value) => {
      draft.prefix = value;
      updateAvailability();
      updatePreview();
    }),
    digits = field(
      create ? "Numbering format" : "Minimum digits",
      draft.digits,
      (value) => {
        draft.digits = create ? Number(value) : value;
        updatePreview();
      },
      create
        ? {
            options: [
              { value: "3", label: "Standard · 3 digits" },
              { value: "4", label: "Extended · 4 digits" },
            ],
          }
        : { type: "number" },
    );
  name.querySelector("input").maxLength = 180;
  const prefixInput = prefix.querySelector("input"),
    status = node("p", "", "muted");
  prefixInput.maxLength = 10;
  status.dataset.prefixStatus = "";
  status.setAttribute("role", "status");
  status.id = prefixInput.id + "-status";
  prefixInput.setAttribute("aria-describedby", status.id);
  async function updateAvailability() {
    const value = draft.prefix.trim();
    status.hidden = !checkPrefix(draft.prefix) || !value;
    if (status.hidden) {
      status.textContent = "";
      return;
    }
    const rows = await projects();
    if (status.hidden || draft.prefix.trim() !== value) return;
    const error = customPrefixError(value, rows || [], projectId);
    status.className = error ? "error" : "muted";
    status.textContent =
      error || (rows ? "Prefix available." : "Prefix will be checked on save.");
  }
  if (!create) {
    digits.querySelector("input").min = 1;
    digits.querySelector("input").max = 8;
    digits.querySelector("input").step = 1;
  }
  editor.fields.append(
    name,
    node("p", "Workspace names can contain up to 180 characters.", "muted"),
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
    ...(featureVisibility().team ? [ownerField] : []),
  );
  if (create) {
    prefix.hidden = prefixInput.disabled = true;
    prefixInput.required = true;
    editor.fields.append(
      checkbox("Assign custom prefix", false, (checked) => {
        automaticPrefix = !checked;
        prefix.hidden = prefixInput.disabled = automaticPrefix;
        if (checked) prefixInput.focus();
        updateAvailability();
        updatePreview();
      }),
    );
  }
  editor.fields.append(prefix, status, digits, preview);
  updateAvailability();
  updatePreview();
  if (!create) {
    const clean = () =>
      Object.keys(original).every((key) => original[key] === draft[key]);
    const onSaved = () => settingsDrafts.delete(ctx.client);
    const archive = projectArchiveSection(ctx, project, editor, clean, onSaved);
    if (project.archived_at) {
      for (const field of editor.fields.querySelectorAll("input,select"))
        field.disabled = true;
      editor.saveButton.hidden = editor.saveButton.disabled = true;
      editor.fields.prepend(archive);
      editor.fields.append(automaticBackupSection(ctx));
      return;
    }
    const duplicates = duplicatePartSection(ctx, clean, onSaved);
    if (duplicates) editor.fields.append(duplicates);
    if (project.prefix !== projectNumber(project) + "-")
      editor.fields.append(
        projectRenumberSection(ctx, project, clean, onSaved),
      );
    editor.fields.append(
      archive,
      automaticBackupSection(ctx),
      projectDeletionSection(ctx, project),
    );
  }
}
