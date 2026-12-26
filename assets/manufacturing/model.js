import {
  normalizePriority,
  normalizeTiming,
  operationLeadTime,
} from "./lead-time.js";
import { departmentName } from "./departments.js";
import { normalizeSpecs } from "./spec-model.js";
export const operationTypes = [
  "Order material",
  "Saw",
  "Mill",
  "Turn",
  "Drill",
  "Grind",
  "Wire EDM",
  "3D print",
  "Deburr",
  "Heat treat",
  "Anodize",
  "Plate",
  "Inspect",
  "Pack",
];
export const emptyManufacturing = () => ({
  operations: [],
  builds: [],
  quantity: null,
  rate: null,
});
// A single build already placed its named operations in the task queue.
// Never replace outstanding work just because no step is checked off yet.
export const hasOpenBuild = (plan) =>
  !plan.workOrders &&
  plan.operations.some((op) => op.title && op.progress?.stage !== "completed");
export const newManufacturingSetup = () => ({
  ...emptyManufacturing(),
  workOrders: true,
});
export const canReleaseWorkOrder = (plan) =>
  plan?.workOrders === true &&
  plan.operations.length > 0 &&
  plan.operations.every((op) => !!op.title);
export const MAX_OPERATIONS = 80;
export const MAX_BUILDS = 250;
export const MAX_DETAILS = 12;
export const MAX_SETUPS = 12;
export const MAX_INSTRUCTION_PHOTOS = 8;
const invalid = (message) => {
  throw Error(message);
};
const id = (value) =>
  typeof value === "string" &&
  /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(value)
    ? value
    : invalid("Invalid manufacturing record ID.");
const object = (value) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? value
    : invalid("Invalid manufacturing record.");
function unique(list, max, map, label) {
  if (!Array.isArray(list) || list.length > max)
    invalid("Use at most " + max + " " + label + ".");
  const clean = list.map(map);
  if (new Set(clean.map((row) => row.id)).size !== clean.length)
    invalid("Duplicate " + label + ".");
  return clean;
}
function text(value, max, label, required = false) {
  if (
    typeof value !== "string" ||
    value.includes("\0") ||
    value.length > max ||
    (required && !value.trim())
  )
    invalid(
      label +
        " must be " +
        (required ? "nonempty " : "") +
        "text of at most " +
        max +
        " characters.",
    );
  return value.trim();
}
function number(
  value,
  label,
  { min = 0, max = 1e7, integer = false, required = false } = {},
) {
  if (value == null && !required) return null;
  if (
    !Number.isFinite(value) ||
    value < min ||
    value > max ||
    (integer && !Number.isInteger(value))
  )
    invalid(
      label +
        " must be " +
        (integer ? "a whole number" : "a number") +
        " from " +
        min +
        " to " +
        max +
        ".",
    );
  return value;
}
const pieces = (value, min = 0, required = false) =>
  number(value, "Quantity", { min, max: 100000, integer: true, required });
export const supportedManufacturingPhoto = (type) =>
  /^image\/(jpeg|png|webp|gif|avif|heic|heif)$/.test(type);

function detail(value) {
  const { id: key, kind, value: content } = object(value);
  const row = { id: id(key), kind };
  if (kind === "photo" || kind === "instructions") row.value = id(content);
  else if (kind === "procedure") {
    if (value.title !== undefined) {
      const title = text(value.title, 120, "Step title");
      if (title) row.title = title;
    }
    if (value.checklistNote !== undefined) {
      const note = text(value.checklistNote, 50, "Checklist note");
      if (note) row.checklistNote = note;
    }
    row.value = text(content, 4000, "Operation instructions", !row.title);
  } else if (["fixture", "tool", "note"].includes(kind))
    row.value = text(content, kind === "note" ? 2000 : 180, kind);
  else if (kind === "document") {
    const link = text(content, 2048, "Document URL", true);
    let url;
    try {
      url = new URL(link);
    } catch {
      invalid("Enter an HTTP or HTTPS document link.");
    }
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    )
      invalid("Enter an HTTP or HTTPS document link.");
    row.value = url.href;
    if (value.name !== undefined) {
      const name = text(value.name, 120, "Document name");
      if (name) row.name = name;
    }
  } else invalid("Choose a type of operation detail.");
  if (kind === "instructions" && value.photoIds !== undefined) {
    if (
      !Array.isArray(value.photoIds) ||
      value.photoIds.length > MAX_INSTRUCTION_PHOTOS
    )
      invalid("Use at most " + MAX_INSTRUCTION_PHOTOS + " instruction photos.");
    const photos = [...new Set(value.photoIds.map(id))];
    if (photos.length) row.photoIds = photos;
  }
  return row;
}
// The server records each transition. A valid history is an exact prefix
// of the stages allowed for this type of operation.
function progress(value, source) {
  const { stage, events } = object(value);
  const path =
    source === "outside" ? ["ordered", "received", "completed"] : ["completed"];
  if (
    !Array.isArray(events) ||
    !events.length ||
    events.length > path.length ||
    stage !== path[events.length - 1]
  )
    invalid("Invalid manufacturing progress.");
  return {
    stage,
    events: events.map((event, i) => {
      const { stage, at, by } = object(event);
      if (
        stage !== path[i] ||
        typeof at !== "string" ||
        !Number.isFinite(Date.parse(at)) ||
        new Date(at).toISOString() !== at
      )
        invalid("Invalid manufacturing event.");
      return { stage, at, by: text(by, 120, "Completed by", true) };
    }),
  };
}
function operation(value) {
  const op = object(value);
  const row = {
    id: id(op.id),
    title: text(op.title, 80, "Operation"),
    source: op.source,
    details: unique(op.details, MAX_DETAILS, detail, "operation details"),
  };
  if (op.priority !== undefined) row.priority = normalizePriority(op.priority);
  if (op.timing !== undefined) {
    const timing = normalizeTiming(op.timing);
    if (Object.keys(timing).length) row.timing = timing;
  }
  // The job-specific note belongs only to the issued operation.
  if (op.partNotes !== undefined)
    row.partNotes = text(op.partNotes, 2000, "Operation notes");
  if (op.specs !== undefined) row.specs = normalizeSpecs(op.specs);
  if (op.setups !== undefined) {
    const setups = unique(
      op.setups,
      MAX_SETUPS,
      (value) => {
        const setup = object(value);
        return {
          id: id(setup.id),
          title: text(setup.title, 80, "Setup name"),
          details: unique(setup.details, MAX_DETAILS, detail, "entries"),
        };
      },
      "setups",
    );
    if (setups.length) row.setups = setups;
  }
  if (op.source === "in-house") {
    row.assignee = text(op.assignee ?? "", 120, "Assigned to");
    row.setup = number(op.setup, "Setup minutes");
    row.machine = number(op.machine, "Machine minutes");
    row.labor = number(op.labor, "Labor minutes");
  } else if (op.source === "outside") {
    if (op.assignee !== undefined)
      row.assignee = text(op.assignee, 120, "Assigned to");
    if (op.vendorId) row.vendorId = id(op.vendorId);
    row.vendor = text(op.vendor ?? "", 180, "Vendor name");
    row.partCost = number(op.partCost, "Cost per part");
    row.batchCost = number(op.batchCost, "Cost per batch");
    if (row.partCost !== null && row.batchCost !== null)
      invalid("Enter either cost per part or cost per batch.");
  } else invalid("Choose In house or Outside vendor.");
  if (op.department !== undefined) {
    const department = departmentName(op.department);
    if (department) row.department = department;
  }
  if (op.assigneeId) row.assigneeId = id(op.assigneeId);
  if (op.progress !== undefined)
    row.progress = progress(op.progress, op.source);
  return row;
}
function build(value) {
  const row = object(value);
  const date = row.date;
  if (
    typeof date !== "string" ||
    !/^\d{4}-\d\d-\d\d$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    invalid("Enter a valid build date.");
  return {
    id: id(row.id),
    date,
    good: pieces(row.good, 0, true),
    notes: text(row.notes, 2000, "Build notes"),
    entries: unique(
      row.entries,
      MAX_OPERATIONS,
      (entry) => {
        const { id: key, title, minutes } = object(entry);
        return {
          id: id(key),
          title: text(title, 80, "Operation", true),
          minutes: number(minutes, "Actual labor minutes"),
        };
      },
      "actual operation times",
    ),
  };
}
export function normalizeManufacturing(value) {
  const plan = object(value);
  const clean = {
    ...(plan.workOrders === true && { workOrders: true }),
    ...(plan.partNotes !== undefined && {
      partNotes: text(plan.partNotes, 2000, "Part notes"),
    }),
    operations: unique(
      plan.operations,
      MAX_OPERATIONS,
      operation,
      "operations",
    ),
    builds: unique(plan.builds, MAX_BUILDS, build, "production records"),
    quantity: pieces(plan.quantity, 1),
    rate: number(plan.rate, "Hourly labor rate"),
  };
  if (plan.priority !== undefined)
    clean.priority = normalizePriority(plan.priority);
  if (clean.workOrders && plan.previousRun)
    clean.previousRun = unique(
      plan.previousRun,
      MAX_OPERATIONS,
      previousStep,
      "previous operations",
    );
  if (clean.workOrders && clean.operations.some((op) => op.progress))
    invalid("Record progress against a work order.");
  if (new TextEncoder().encode(JSON.stringify(clean)).length > 90000)
    invalid("This part's manufacturing plan exceeds 90 KB.");
  return clean;
}
function previousStep(value) {
  const op = object(value);
  if (
    !["in-house", "outside"].includes(op.source) ||
    op.progress?.stage !== "completed"
  )
    invalid("Only completed work belongs in production history.");
  return {
    id: id(op.id),
    title: text(op.title, 80, "Operation", true),
    source: op.source,
    ...(op.department && { department: departmentName(op.department) }),
    assignee: text(op.assignee ?? "", 120, "Assigned to"),
    vendor: text(op.vendor ?? "", 180, "Vendor name"),
    progress: progress(op.progress, op.source),
  };
}
export function productionSetup(plan) {
  const next = structuredClone(plan);
  const finished = next.operations.filter((op) => op.progress);
  if (finished.length) {
    if (
      next.operations.some(
        (op) => op.title && op.progress?.stage !== "completed",
      )
    )
      invalid("Finish the current build before switching to work orders.");
    next.previousRun = finished.map(previousStep);
  }
  for (const op of next.operations) delete op.progress;
  next.workOrders = true;
  return normalizeManufacturing(next);
}
export const normalizeManufacturingTemplates = (value) =>
  unique(
    value,
    70,
    (template) => {
      const row = object(template);
      return {
        id: id(row.id),
        name: text(row.name, 120, "Template name", true),
        text: text(row.text, 4000, "Manufacturing instructions", true),
      };
    },
    "manufacturing templates",
  );
export function manufacturingReferences(plan, kind) {
  return [
    ...new Set(
      plan.operations.flatMap((op) => {
        const details = (op.setups || []).flatMap((setup) => setup.details);
        return [...op.details, ...details].flatMap((row) =>
          row.kind === kind
            ? [row.value]
            : kind === "photo" && row.kind === "instructions"
              ? row.photoIds || []
              : [],
        );
      }),
    ),
  ];
}
export function estimateManufacturing(
  plan,
  quantity,
  priority = plan.priority,
) {
  const inside = plan.operations.filter(
    (op) => op.title && op.source === "in-house",
  );
  const prices = plan.operations
    .filter((op) => op.title && op.source === "outside")
    .map((op) => (op.partCost != null ? op.partCost * quantity : op.batchCost));
  const hasLabor = inside.some((op) => op.setup != null || op.labor != null);
  const hasMachine = inside.some((op) => op.machine != null);
  const labor = hasLabor
    ? inside.reduce(
        (sum, op) => sum + (op.setup ?? 0) + (op.labor ?? 0) * quantity,
        0,
      )
    : null;
  const machine = hasMachine
    ? inside.reduce((sum, op) => sum + (op.machine ?? 0) * quantity, 0)
    : null;
  const hasVendorCost = prices.some((price) => price != null);
  const outside = hasVendorCost
    ? prices.reduce((sum, price) => sum + (price ?? 0), 0)
    : null;
  const fees = plan.operations
    .filter((op) => op.title)
    .map((op) => operationLeadTime(op, quantity, priority).fee);
  const expedite = fees.reduce((total, fee) => total + (fee ?? 0), 0);
  const missingExpedite = fees.includes(null);
  const hasLaborCost = plan.rate != null && hasLabor;
  return {
    labor,
    machine,
    outside,
    ...(expedite > 0 && { expedite }),
    ...(missingExpedite && { missingExpedite }),
    missingVendorCost: prices.some((price) => price == null),
    incomplete:
      missingExpedite ||
      prices.some((price) => price == null) ||
      (plan.rate != null &&
        inside.some((op) => op.setup == null || op.labor == null)),
    total:
      hasVendorCost || hasLaborCost || expedite > 0
        ? expedite +
          (outside ?? 0) +
          (hasLaborCost ? (plan.rate * labor) / 60 : 0)
        : null,
  };
}
