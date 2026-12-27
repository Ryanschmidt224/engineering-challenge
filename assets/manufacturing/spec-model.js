// An operation holds a snapshot of its fields. Editing the library never
// reinterprets previously saved work, drawing decisions or issued orders.
const fieldTypes = ["text", "number", "dropdown", "checkbox", "document"];
const filePattern = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const invalid = (message) => {
  throw Error(message);
};
const key = (text) => text.trim().replace(/\s+/g, " ").toLowerCase();

function starter(label, type = "text", options = []) {
  return {
    id: key(label).replaceAll(" ", "-"),
    label,
    type,
    options,
    defaultValue: "",
    required: false,
    share: true,
  };
}

export const materialCerts = "Material Certs Required?";

// Keep stable IDs and stored answers for prior drawings and issued orders.
// Custom fields added in Settings get their own IDs, even with these labels.
export const earlierMaterialField = (field) =>
  field.type === "text" &&
  ((field.id === "material-grade" && field.label === "Material grade") ||
    (field.id === "cut-length" && field.label === "Cut length"));

export const asksForCerts = (field) =>
  field.type === "checkbox" &&
  field.id === "material-certification" &&
  (field.label === "Material certification" || field.label === materialCerts);

export const defaultOperationFields = () => [
  {
    title: "Order material",
    fields: [
      starter("Material type"),
      starter("Material size"),
      starter("Quantity", "number"),
      starter("Drawing", "document"),
      {
        ...starter("Material certification", "checkbox"),
        label: materialCerts,
      },
      starter("Special instructions"),
    ],
  },
  {
    title: "Anodize",
    fields: [
      starter("Anodize type", "dropdown", ["Type I", "Type II", "Type III"]),
      starter("Thickness"),
      starter("Color"),
      starter("Finish"),
      starter("Masking requirements"),
      starter("Drawing", "document"),
      starter("Certification requirements"),
      starter("Special instructions"),
    ],
  },
];

function text(value, max, label, required = false) {
  if (
    typeof value !== "string" ||
    value.length > max ||
    /[\x00-\x1f\x7f]/.test(value) ||
    (required && !value.trim())
  )
    invalid("Enter a valid " + label + " (up to " + max + " characters).");
  return value.trim();
}
function flag(value) {
  if (value !== undefined && typeof value !== "boolean")
    invalid("Use a checkbox for this field setting.");
  return value === true;
}
function unique(items, max, label, clean) {
  if (!Array.isArray(items) || items.length > max)
    invalid("Use up to " + max + " " + label + ".");
  const found = new Set();
  return items.map((entry) => {
    const next = clean(entry);
    const name = key(
      typeof next === "string" ? next : (next.label ?? next.title),
    );
    if (found.has(name)) invalid("Remove duplicate " + label + ".");
    found.add(name);
    return next;
  });
}
function fieldValue(value, field, defaulting = false) {
  const { type, options, label } = field;
  const raw = text(value ?? "", defaulting ? 300 : 500, label);
  if (!raw) return "";
  if (
    type === "number" &&
    (raw.length > 64 ||
      !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) ||
      !Number.isFinite(Number(raw)))
  )
    invalid("Enter a number for " + label + ".");
  if (type === "dropdown" && !options.includes(raw))
    invalid("Choose an available option for " + label + ".");
  if (type === "checkbox" && !["yes", "no"].includes(raw))
    invalid("Choose yes or no for " + label + ".");
  if (type === "document" && (defaulting || !filePattern.test(raw)))
    invalid("Choose a saved PDF for " + label + ".");
  return raw;
}
function fields(items, snapshot = false) {
  const ids = new Set();
  return unique(items, 24, "fields", (f) => {
    if (!f || !fieldTypes.includes(f.type)) invalid("Choose a field type.");
    if (
      typeof f.id !== "string" ||
      !/^[a-z\d_-]{1,64}$/i.test(f.id) ||
      ids.has(f.id)
    )
      invalid("Use a unique ID for each field.");
    ids.add(f.id);
    const label = text(f.label, 80, "field name", true);
    const options =
      f.type === "dropdown"
        ? unique(f.options, 40, "dropdown options", (o) =>
            text(o, 100, "option", true),
          )
        : [];
    if (f.type === "dropdown" && !options.length)
      invalid("Add an option for " + label + ".");
    const next = {
      id: f.id,
      label,
      type: f.type,
      options,
      defaultValue: "",
      required: flag(f.required),
      share: flag(f.share),
    };
    next.defaultValue = fieldValue(f.defaultValue, next, true);
    if (snapshot) {
      next.value = fieldValue(f.value, next);
      next.seeDrawing = flag(f.seeDrawing);
      if (next.type === "document" && next.seeDrawing)
        invalid("Choose the document itself.");
    }
    return next;
  });
}
export function normalizeOperationFields(value) {
  const clean = unique(value, 40, "operation types", (op) => ({
    title: text(op?.title, 80, "operation name", true).replace(/\s+/g, " "),
    fields: fields(op.fields),
  }));
  // Upgrade stored starter templates when read. normalizeSpecs deliberately
  // bypasses this step so editing another value cannot rewrite a snapshot.
  for (const op of clean) {
    if (key(op.title) !== "order material") continue;
    op.fields = op.fields.filter((row) => !earlierMaterialField(row));
    const certs = op.fields.find(asksForCerts);
    if (
      certs &&
      !op.fields.some((row) => key(row.label) === key(materialCerts))
    )
      certs.label = materialCerts;
  }
  if (JSON.stringify(clean).length > 150000)
    invalid("Reduce the total size of operation fields to 150,000 characters.");
  return clean;
}

export function specsFor(title, library = defaultOperationFields()) {
  const selected = library?.find((row) => key(row.title) === key(title));
  if (!selected?.fields.length) return;
  return {
    fields: structuredClone(selected.fields).map((f) => ({
      ...f,
      value: f.defaultValue,
      seeDrawing: false,
    })),
    drawingId: "",
  };
}

export function normalizeSpecs(value) {
  const clean = {
    fields: fields(value?.fields, true),
    drawingId: value.drawingId ?? "",
  };
  if (
    typeof clean.drawingId !== "string" ||
    (clean.drawingId && !filePattern.test(clean.drawingId))
  )
    invalid("Choose a PDF drawing.");
  const first = clean.fields.find((f) => f.type === "document");
  if (first && first.value !== clean.drawingId)
    invalid("Use the selected PDF as the drawing.");
  if (value.verified !== undefined) {
    const { at, by, version } = value.verified || {};
    if (
      typeof at !== "string" ||
      !Number.isFinite(Date.parse(at)) ||
      new Date(at).toISOString() !== at
    )
      invalid("Invalid verification date.");
    clean.verified = {
      by: text(by, 120, "verifier", true),
      at,
      version: text(version, 32000, "drawing version", true),
    };
  }
  if (flag(value.verify)) clean.verify = true;
  return clean;
}

// The work order and the buyer need the same drawing set. Released jobs
// keep their signed revision even after a new print is added to the part.
export function drawingPdf(file) {
  return (
    /\.pdf$/i.test(file.name) &&
    ["", "application/pdf", "application/octet-stream"].includes(
      (file.content_type || "").toLowerCase(),
    )
  );
}

export function releasedDrawings(order) {
  return (order.releaseFiles || []).filter(
    (file) => file.kind === "drawing" && drawingPdf(file),
  );
}

// PDF records are immutable. A different set of active records requires
// another check against the print, even if the file names did not change.
const fileKey = (file) => file.fileId ?? file.id;
export const drawingVersion = (files) => files.map(fileKey).sort().join("/");
export function specIssues(specs, files) {
  if (!specs) return [];
  const active = new Set(files.map(fileKey)),
    issues = [];
  if (specs.drawingId && !active.has(specs.drawingId))
    issues.push("Choose a current drawing.");
  if (!specs.drawingId && specs.fields.some((f) => f.seeDrawing))
    issues.push("Select the PDF for See Drawing.");
  for (const f of specs.fields) {
    if (f.seeDrawing || earlierMaterialField(f)) continue;
    if (f.required && !f.value)
      issues.push(
        asksForCerts(f)
          ? "Choose Yes or No for material certs."
          : f.label + " is required.",
      );
    else if (
      f.type === "document" &&
      f.value &&
      f.value !== specs.drawingId &&
      !active.has(f.value)
    )
      issues.push("Choose a current PDF for " + f.label + ".");
  }
  return issues;
}
export const isVerified = (specs, files) =>
  !!(
    specs?.drawingId &&
    specs.verified &&
    specs.verified.version === drawingVersion(files) &&
    !specIssues(specs, files).length
  );

export function specSummary(specs, files) {
  const entries = [],
    drawingIds = new Set();
  const pdfs = new Map(files.map((f) => [fileKey(f), f.name]));
  for (const f of specs?.fields || []) {
    if (!f.share || (!f.value && !f.seeDrawing)) continue;
    let value = f.value;
    if (f.seeDrawing) {
      value = "See Drawing";
      // A reference in the printed text does not grant permission to
      // share a file. Only a shared document field can preselect its PDF.
    } else if (f.type === "document") {
      if (!pdfs.has(value)) continue;
      drawingIds.add(value);
      value = pdfs.get(value);
    } else if (f.type === "checkbox") value = value === "yes" ? "Yes" : "No";
    entries.push({ label: f.label, value });
  }
  return {
    entries,
    drawingIds: [...drawingIds],
    issues: specIssues(specs, files),
    unverified: !!(specs?.fields.length && !isVerified(specs, files)),
  };
}
