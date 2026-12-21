import {
  featureVisibility,
  applyFeatureVisibility,
} from "./feature-visibility.js";
import {
  defaultWebsiteSettings,
  visibleFeatures,
  independentSettingKeys,
  featureKeys,
} from "./website-settings-model.js";

// Deduplicate only requests that are still running. A settled request must not
// become a page-lifetime cache of the owner/tag choices.
let settings = defaultWebsiteSettings();
let pending = null;
let generation = 0;
const changeKey = "buildingschmidt:website-settings-changed";
export const websiteSettings = () => settings;

function acceptSettings(data) {
  const previous = settings;
  settings = data;
  applyFeatureVisibility(visibleFeatures(settings));
  if (
    typeof window !== "undefined" &&
    (previous.defaultOwnerId !== settings.defaultOwnerId ||
      JSON.stringify(previous.ownerPeople) !==
        JSON.stringify(settings.ownerPeople))
  ) {
    window.dispatchEvent(
      new CustomEvent("bs-owner-choices", { detail: settings }),
    );
  }
}

export async function loadFeatureVisibility() {
  // A failed refresh should not discard the last known navigation preferences.
  try {
    await loadWebsiteSettings();
  } catch {}
  return featureVisibility();
}

export function loadWebsiteSettings() {
  if (pending) return pending;
  const started = generation;
  const request = fetch("/api/project-engine/settings", {
    credentials: "same-origin",
    cache: "no-store",
  }).then(async (response) => {
    const data = await response.json();
    if (!response.ok)
      throw Object.assign(
        Error(data.error || "Website settings could not be loaded."),
        { status: response.status },
      );
    // A GET started before a successful local save cannot overwrite that save.
    if (started === generation) acceptSettings(data);
    return settings;
  });
  pending = request;
  request
    .finally(() => {
      if (pending === request) pending = null;
    })
    .catch(() => {});
  return request;
}

export function settingsSaved(value) {
  generation++;
  pending = null;
  acceptSettings(value);
  // Storage carries only an invalidation marker, never the settings or secrets.
  // If unavailable, focus/visibility refresh and navigation still work.
  try {
    localStorage.setItem(changeKey, String(value.revision));
  } catch {}
}

export function ownerChoices(current = []) {
  return [...new Set([...settings.owners, ...current.filter(Boolean)])];
}

function refresh() {
  if (!settings.revision) return;
  // Refresh the shared choices without rerendering or discarding editor drafts.
  void loadWebsiteSettings().catch(() => {});
}
if (typeof window !== "undefined") {
  window.addEventListener("focus", refresh);
  // People are also the project-owner directory. Discard any request
  // started before the change, including a save from a different tab.
  window.addEventListener("bs-team-changed", () => {
    generation++;
    pending = null;
    refresh();
  });
  window.addEventListener("storage", (event) => {
    if (event.key === changeKey) {
      generation++;
      pending = null;
      refresh();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refresh();
  });
}

// Each editor owns a single section of the same revisioned settings row.
// Preserve newer edits in other sections while refusing conflicting ones.
export async function saveWebsiteSetting(key, value, baseline) {
  if (!independentSettingKeys.includes(key))
    throw Error("Choose a valid website setting.");
  const current = await loadWebsiteSettings();
  const stored = JSON.stringify(current[key] ?? null);
  if (stored === JSON.stringify(value)) return current;
  if (stored !== JSON.stringify(baseline ?? null))
    throw Object.assign(
      Error(
        "These settings changed elsewhere. Reload and review your changes.",
      ),
      { status: 409 },
    );
  return patchSettings(current, { [key]: value });
}

// Pause or restore the five switches in one revision. Preserve concurrent
// edits to unrelated sections, but never silently replace a newer preset.
export async function saveFeatureSettings(patch, baseline) {
  const keys = [...featureKeys, "previousFeatures"];
  if (!patch || Object.keys(patch).some((k) => !keys.includes(k)))
    throw Error("Choose valid features.");
  const current = await loadWebsiteSettings();
  if (
    keys.some((k) => JSON.stringify(baseline[k]) !== JSON.stringify(current[k]))
  )
    throw Object.assign(
      Error("Features changed elsewhere. Review the current selections."),
      { status: 409 },
    );
  return patchSettings(current, patch);
}

async function patchSettings(current, patch) {
  const response = await fetch("/api/project-engine/settings", {
    method: "PATCH",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      expectedRevision: current.revision,
      value: { ...current, ...patch },
    }),
  });
  const data = await response.json();
  if (!response.ok)
    throw Object.assign(Error(data.error || "Unable to save settings."), {
      status: response.status,
    });
  settingsSaved(data);
  return data;
}
