import { initCadHelperSettings } from "./cad-helper-ui.js";
import { beginActivity } from "./activity-feedback.js";
import { backupReminderSettings } from "./backup-reminder-settings.js";
import { projectRestorePicker } from "./project-restore-controls.js";
import { createProjectClient } from "./project-client.js";
import { automaticSiteBackupStatus } from "./automatic-site-backups.js";
import { automaticBackupStatus } from "./automatic-backup-status.js";
import { backupAllDataButton } from "./site-data-backup.js";
import { node, field, actions } from "./workshop-ui.js";
import { initSiteHeader } from "./site-header.js";
import { featureVisibility } from "./feature-visibility.js";
import { initTeamSettings } from "./team-settings.js";
import { initManufacturingDisplay } from "./manufacturing/display.js";
import { initOperationFields } from "./manufacturing/field-settings.js";
import { initTemplates } from "./manufacturing/template-editor.js";
import { initVisibilitySettings } from "./visibility-settings.js";
import {
  loadWebsiteSettings,
  settingsSaved,
} from "./website-settings-client.js";
import { normalizeWebsiteSettings } from "./website-settings-model.js";
initSiteHeader();
const root = document.querySelector("[data-website-settings]"),
  notice = document.querySelector("[data-notice]"),
  button = (...args) => window.BSUI.button(...args);
let baseline,
  syncOwners,
  syncOwnerVisibility,
  syncDisplay,
  syncVisibility,
  settingsMounted = false;
let draft,
  dirty = false;
window.addEventListener("bs-owner-choices", (event) =>
  syncOwners?.(event.detail),
);
window.addEventListener("feature-visibility-changed", () =>
  syncOwnerVisibility?.(),
);
const backup = window.BSUI.section({
  title: "Data backup",
  role: "website-backup",
  open: true,
});
backup.root.id = "data-backup";
const backupButton = backupAllDataButton();
const projectChecks = window.BSUI.section({
  title: "Project backup checks",
  role: "project-backup-checks",
});
projectChecks.body.append(
  node(
    "p",
    "Individual workspace backups cover one workspace at a time. They supplement the whole-site copies above.",
    "muted",
  ),
  automaticBackupStatus(),
);
backup.body.append(
  node(
    "p",
    "Nightly backups run daily at 2:17 am Arizona time and cover parts, assemblies, the catalog, Lessons Learned, account data and stored files. The seven latest verified copies are kept in the same Cloudflare account. Backup copies are excluded to prevent recursive growth.",
    "muted",
  ),
  backupReminderSettings(),
  automaticSiteBackupStatus(),
  projectChecks.root,
  node(
    "p",
    "Backup all data downloads parts, assemblies, the catalog, Lessons Learned, account data and stored files to your device. Keep a checked copy outside Cloudflare. A catalog export covers only the parts catalog.",
    "muted",
  ),
  backupButton,
);
const codeDownload = node("a", "Download website code", "ui-button");
codeDownload.href =
  "https://github.com/Ryanschmidt224/engineering-challenge/archive/refs/heads/main.zip";
codeDownload.target = "_blank";
codeDownload.rel = "noopener noreferrer";
backup.body.append(
  codeDownload,
  node(
    "p",
    "Save the code ZIP beside your data backup outside Cloudflare. It contains current source code, not Git history, site data or secrets. Downloading code does not reset the data-backup reminder.",
    "muted",
  ),
);
if (backupButton.disabled)
  backup.body.append(node("p", backupButton.title, "muted"));
root.after(backup.root);
function locateBackup() {
  if (location.hash === "#data-backup") {
    backup.root.open = true;
    requestAnimationFrame(() => backup.root.scrollIntoView());
  }
}
window.addEventListener("hashchange", locateBackup);
const report = (message) => {
  notice.textContent = message;
};
const restore = window.BSUI.section({
  title: "Restore project backup",
  role: "website-project-restore",
});
restore.body.append(
  node(
    "p",
    "Restore a .bsproject backup as a separate project with independent items and files. The copy keeps the original part numbers. Use Backup all data to preserve links between projects.",
    "muted",
  ),
  projectRestorePicker({
    client: createProjectClient(),
    notify: report,
    onRestored: (result) => {
      const { detachedItems, duplicatePartNumbers } = result.recovery || {};
      report(
        "Recovered copy created with " +
          result.verifiedFiles +
          " verified files. " +
          (detachedItems
            ? `Restored ${detachedItems} linked ${detachedItems === 1 ? "item" : "items"} independently. `
            : "") +
          (duplicatePartNumbers
            ? `${duplicatePartNumbers} part ${duplicatePartNumbers === 1 ? "number is" : "numbers are"} already reserved in the library. Review these numbers before reusing the restored items. `
            : ""),
      );
      const link = node("a", "Open restored project", "ui-button");
      link.href =
        "project.html?project=" + encodeURIComponent(result.projectId);
      notice.append(link);
    },
  }),
);
const legacy = window.BSUI.section({
  title: "Legacy records",
  role: "legacy-records",
});
const originals = node("a", "Original records", "ui-button");
originals.href = "/project.html?view=originals";
legacy.body.append(
  node(
    "p",
    "Review earlier project notes, files, history and development tests from the move to Parts.",
    "muted",
  ),
  originals,
);
// Only converted accounts have a migration receipt. The original URLs stay
// valid so a bookmark to an old test still reaches its supporting records.
legacy.root.hidden = true;
backup.root.after(restore.root, legacy.root);

async function read() {
  const finishActivity = beginActivity(root.parentElement, "Loading settings…");
  try {
    const data = await loadWebsiteSettings();
    draft = normalizeWebsiteSettings(data);
    baseline = data;
    restore.root.hidden = !!data.partsOnly;
    projectChecks.root.hidden = !!data.partsOnly;
    legacy.root.hidden = !data.partsOnly;
    dirty = false;
    if (!settingsMounted) {
      initTeamSettings(root);
      const people = document.getElementById("people");
      syncVisibility = initVisibilitySettings(people, data);
      initCadHelperSettings(people);
      initTemplates(root);
      const templates = document.getElementById("manufacturing-templates");
      syncDisplay = initManufacturingDisplay(templates, draft);
      initOperationFields(templates, draft.operationFields);
      settingsMounted = true;
    } else {
      syncVisibility(data);
      syncDisplay(draft);
    }
    render();
  } finally {
    finishActivity();
  }
}
function render() {
  root.replaceChildren();
  const form = node("form"),
    owners = window.BSUI.section({
      title: "Project owners",
      role: "website-owners",
      open: true,
    }),
    tags = window.BSUI.section({
      title: "Tags",
      role: "website-tags",
      open: true,
    });
  let originalOwner = baseline.defaultOwnerId ?? "";
  const defaultField = field(
    "Default project owner",
    originalOwner,
    () => {
      dirty = true;
    },
    { options: [], required: true },
  );
  const select = defaultField.querySelector("select");
  let hasOwners = false;
  syncOwnerVisibility = () => {
    owners.root.hidden = !!baseline.partsOnly || !featureVisibility().team;
    select.disabled = owners.root.hidden || !hasOwners;
  };
  // Update just the selector. Keep tag drafts, focus and an unsaved owner
  // selection intact when the same person is renamed in People.
  syncOwners = (data) => {
    const changed = select.options.length && select.value !== originalOwner;
    if (!changed) originalOwner = data.defaultOwnerId ?? "";
    const selected = changed ? select.value : originalOwner;
    const people = data.ownerPeople ?? [];
    hasOwners = people.length > 0;
    syncOwnerVisibility();
    if (!hasOwners) {
      select.replaceChildren(new Option("Add or rename a person first", ""));
      return;
    }
    select.replaceChildren(
      ...people.map(({ id, name }) => new Option(name, id)),
    );
    select.value = selected;
    if (select.selectedIndex < 0) {
      select.prepend(new Option("Choose an active person", ""));
      select.value = "";
      report(
        "The selected person is no longer available. Choose an active project owner.",
      );
    }
  };
  syncOwners(baseline);
  const manage = node("a", "Manage people");
  manage.href = "#people";
  manage.onclick = () => {
    const people = document.getElementById("people");
    people.open = true;
    people.scrollIntoView();
  };
  const guide = node(
    "p",
    "New projects start with this person. Choose an active person with a name of up to 80 characters. ",
    "muted",
  );
  guide.append(manage);
  owners.body.append(defaultField, guide);

  const rows = node("div", "", "ui-settings-list"),
    tagLabel = "Tag";
  const drawTags = () => {
    rows.replaceChildren();
    draft.tags.forEach((value, index) => {
      const row = node("div", "", "ui-settings-row"),
        input = node("input", "", "ui-control");
      input.value = value;
      input.maxLength = 60;
      input.required = true;
      input.setAttribute("aria-label", tagLabel + " " + (index + 1));
      input.oninput = () => {
        draft.tags[index] = input.value;
        dirty = true;
      };
      row.append(
        input,
        button(
          "Remove",
          () => {
            draft.tags.splice(index, 1);
            dirty = true;
            drawTags();
          },
          { variant: "quiet", small: true },
        ),
      );
      rows.append(row);
    });
  };
  drawTags();
  tags.body.append(
    rows,
    button("Add " + tagLabel.toLowerCase(), () => {
      draft.tags.push("");
      dirty = true;
      drawTags();
      rows.lastElementChild.querySelector("input").focus();
    }),
  );
  const save = button("Save settings", () => form.requestSubmit(), {
      variant: "primary",
    }),
    reload = button("Reload settings", async () => {
      if (
        !dirty ||
        (await window.BSDialogs.confirm(
          "Discard unsaved settings and reload?",
          { title: "Reload settings?", confirmLabel: "Reload settings" },
        ))
      )
        void read().catch((error) => report(error.message));
    });
  form.append(owners.root, tags.root, actions(save, reload));
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    save.disabled = true;
    const finishActivity = beginActivity(form, "Saving settings…");
    try {
      // Always resolve the chosen ID against the current directory. Names
      // can change while this form is open, but a different owner is a conflict.
      const editingOwner = !select.disabled && select.value !== originalOwner;
      const latest = await loadWebsiteSettings();
      const tagsChanged =
        JSON.stringify(draft.tags) !== JSON.stringify(baseline.tags);
      const ownerChanged = latest.showTeam && editingOwner;
      if (
        (tagsChanged &&
          JSON.stringify(latest.tags) !== JSON.stringify(baseline.tags)) ||
        (ownerChanged &&
          latest.defaultOwnerId !== originalOwner &&
          latest.defaultOwnerId !== select.value)
      )
        throw Error(
          "Website settings changed. Reload and review before saving.",
        );
      // Saving tags while Team is off must not submit a hidden owner draft.
      const person = ownerChanged
        ? latest.ownerPeople?.find(({ id }) => id === select.value)
        : null;
      if (ownerChanged && !person)
        throw Error("Choose an active project owner.");
      const value = normalizeWebsiteSettings({
          ...latest,
          tags: tagsChanged ? draft.tags : latest.tags,
          defaultOwner: person?.name ?? latest.defaultOwner,
        }),
        response = await fetch("/api/project-engine/settings", {
          method: "PATCH",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            expectedRevision: latest.revision,
            value: {
              ...value,
              defaultOwnerId: person?.id ?? latest.defaultOwnerId,
            },
          }),
        }),
        data = await response.json();
      if (!response.ok)
        throw Error(data.error || "Settings could not be saved.");
      settingsSaved(data);
      draft = normalizeWebsiteSettings(data);
      baseline = data;
      restore.root.hidden = !!data.partsOnly;
      projectChecks.root.hidden = !!data.partsOnly;
      legacy.root.hidden = !data.partsOnly;
      dirty = false;
      render();
      report("Website settings saved.");
    } catch (error) {
      report(error.message);
    } finally {
      finishActivity();
      save.disabled = false;
    }
  };
  root.append(form);
  locateBackup();
}
addEventListener("beforeunload", (event) => {
  if (dirty) {
    event.preventDefault();
    event.returnValue = "";
  }
});
void read().catch((error) => {
  report(error.message);
  root.replaceChildren(
    button(
      "Try again",
      () => void read().catch((error) => report(error.message)),
    ),
  );
});
