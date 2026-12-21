import {
  defaultOperationFields,
  normalizeOperationFields,
} from "./manufacturing/spec-model.js";
import {
  normalizeBackupReminder,
  defaultBackupReminder,
} from "./backup-reminder-model.js";
import { projectOwners } from "./project-owners.js";
export const featureKeys = [
  "showInventory",
  "showPurchasing",
  "showTeam",
  "showProduction",
  "automaticReplenishment",
];
export const simpleFeatures = Object.fromEntries(
  featureKeys.map((key) => [key, false]),
);

// These settings save independently of the project owner and tag form.
export const independentSettingKeys = [
  "operationFields",
  "manufacturingDisplay",
  "manufacturingBatches",
  ...featureKeys,
  "previousFeatures",
];

export const defaultWebsiteSettings = () => ({
  tags: ["Electronics", "PCB Design", "3D Printing", "Mechanical", "Software"],
  owners: [...projectOwners],
  defaultOwner: "Ryan",
  backupReminder: defaultBackupReminder(),
  operationFields: defaultOperationFields(),
  manufacturingDisplay: null,
  manufacturingBatches: false,
  showInventory: true,
  showPurchasing: true,
  showTeam: true,
  showProduction: true,
  automaticReplenishment: true,
  previousFeatures: null,
});
export function normalizeWebsiteSettings(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Invalid website settings.");
  const result = {};
  for (const [key, max, length] of [
    ["tags", 100, 60],
    ["owners", 500, 80],
  ]) {
    if (
      !Array.isArray(value[key]) ||
      value[key].length > max ||
      (key === "owners" && !value[key].length)
    )
      throw Error("Choose 1–500 owners and at most 100 tags.");
    const seen = new Set();
    result[key] = value[key].map((name) => {
      if (
        typeof name !== "string" ||
        !name.trim() ||
        name.trim().length > length ||
        /[\x00-\x1f\x7f]/.test(name)
      )
        throw Error(
          "Enter a valid " +
            key +
            " name of at most " +
            length +
            " characters.",
        );
      name = name.trim();
      const id = name.toLowerCase();
      if (seen.has(id)) throw Error("Remove duplicate " + key + ".");
      seen.add(id);
      return name;
    });
  }
  const defaultOwner =
    typeof value.defaultOwner === "string" ? value.defaultOwner.trim() : "";
  if (!result.owners.includes(defaultOwner))
    throw Error("Choose a default from the owner list.");
  result.defaultOwner = defaultOwner;
  result.backupReminder = normalizeBackupReminder(value.backupReminder);
  result.operationFields =
    value.operationFields === undefined
      ? defaultOperationFields()
      : normalizeOperationFields(value.operationFields);
  result.manufacturingDisplay = normalizeDisplay(value.manufacturingDisplay);
  if (
    value.manufacturingBatches !== undefined &&
    typeof value.manufacturingBatches !== "boolean"
  )
    throw Error("Choose whether to show Manufacturing batches.");
  result.manufacturingBatches = value.manufacturingBatches === true;
  for (const key of featureKeys) {
    if (value[key] !== undefined && typeof value[key] !== "boolean")
      throw Error(
        "Choose whether to show inventory or purchasing and use true or false for each feature.",
      );
    result[key] = value[key] !== false;
  }
  const prior = value.previousFeatures;
  result.previousFeatures = null;
  if (prior != null) {
    if (
      typeof prior !== "object" ||
      Array.isArray(prior) ||
      !featureKeys.every((key) => typeof prior[key] === "boolean")
    )
      throw Error("Invalid previous feature selection.");
    result.previousFeatures = Object.fromEntries(
      featureKeys.map((key) => [key, prior[key]]),
    );
  }
  return result;
}

// Only these flags may be included in the task-only response.
export const visibleFeatures = (settings) => ({
  inventory: settings?.showInventory !== false,
  purchasing: settings?.showPurchasing !== false,
  team: settings?.showTeam !== false,
  production: settings?.showProduction !== false,
  automation: settings?.automaticReplenishment !== false,
});

function normalizeDisplay(value) {
  if (value == null) return null;
  const allowed = new Set([
    "source",
    "assignee",
    "task",
    "setup",
    "machine",
    "labor",
    "cost",
    "po",
    "location",
  ]);
  const result = {};
  for (const width of ["desktop", "tablet", "phone"]) {
    const columns = value[width];
    if (
      !Array.isArray(columns) ||
      columns.length > allowed.size ||
      columns.some((c) => !allowed.has(c)) ||
      new Set(columns).size !== columns.length
    )
      throw Error("Choose valid Manufacturing columns for each screen size.");
    result[width] = [...columns];
  }
  return result;
}
