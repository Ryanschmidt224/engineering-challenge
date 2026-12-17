import {
  defaultOperationFields,
  normalizeOperationFields,
} from "./manufacturing/spec-model.js";
import {
  normalizeBackupReminder,
  defaultBackupReminder,
} from "./backup-reminder-model.js";
import { projectOwners } from "./project-owners.js";
// These settings save independently of the project owner and tag form.
export const manufacturingSettingKeys = [
  "operationFields",
  "manufacturingDisplay",
  "manufacturingBatches",
];

export const defaultWebsiteSettings = () => ({
  tags: ["Electronics", "PCB Design", "3D Printing", "Mechanical", "Software"],
  owners: [...projectOwners],
  defaultOwner: "Ryan",
  backupReminder: defaultBackupReminder(),
  operationFields: defaultOperationFields(),
  manufacturingDisplay: null,
  manufacturingBatches: false,
});
export function normalizeWebsiteSettings(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Invalid website settings.");
  const result = {};
  for (const [key, max, length] of [
    ["tags", 100, 60],
    ["owners", 50, 80],
  ]) {
    if (
      !Array.isArray(value[key]) ||
      value[key].length > max ||
      (key === "owners" && !value[key].length)
    )
      throw Error("Choose 1–50 owners and at most 100 tags.");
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
  return result;
}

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
