// Template edits are owner commands in the same revisioned ledger as batches.
// Never accept progress, stock effects or historical events in a template.
import { uuid } from "./project-state.js";
import { resolveEntry } from "../../assets/manufacturing/workflow.js";
import {
  routeActions,
  routeLimit,
  hasDestination,
} from "../../assets/manufacturing/template-model.js";

function invalid(message) {
  throw Object.assign(new Error(message), { status: 400 });
}

function text(value, max, field, multiline = false) {
  if (value == null) return "";
  const disallowed = multiline
    ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/
    : /[\x00-\x1f\x7f]/;
  if (typeof value !== "string" || value.length > max || disallowed.test(value))
    invalid(
      "Enter valid text for " + field + " (up to " + max + " characters).",
    );
  return value.trim();
}

function directoryName(team, kind, id, supplied) {
  const name = text(supplied, kind === "people" ? 120 : 180, "the assignment");
  if (id != null && id !== "" && !uuid(id))
    invalid("Choose a valid directory entry.");
  if (!id && !name) return { id: "", name: "" };
  const entry = resolveEntry(team[kind], id, name);
  if (!entry || entry.archived)
    invalid(
      kind === "people"
        ? "Choose an active person or leave the assignment blank."
        : "Choose an active vendor or leave the vendor blank.",
    );
  return entry;
}

export function validateSteps(steps, team, allowDraft = false) {
  if (
    !Array.isArray(steps) ||
    (!allowDraft && !steps.length) ||
    steps.length > routeLimit
  )
    invalid("Use between 1 and " + routeLimit + " steps.");
  const seen = new Set();
  return steps.map((step) => {
    if (!uuid(step?.id) || seen.has(step.id.toLowerCase()))
      invalid("Each step needs a unique ID.");
    seen.add(step.id.toLowerCase());
    const { id, kind } = step;
    if (typeof kind !== "string" || !Object.hasOwn(routeActions, kind))
      invalid("Choose a valid step action.");
    const label = text(step.label, 100, "the step name");
    if (!allowDraft && !label) invalid("Name each step.");
    const person = directoryName(team, "people", step.ownerId, step.owner);
    const place = text(step.place, 100, "the destination");
    return {
      id,
      label,
      kind,
      ownerId: person.id,
      owner: person.name,
      place: hasDestination(kind) ? place : "",
      note: text(step.note, 1000, "the instructions", true),
    };
  });
}

export function saveTemplate(state, command, team, now) {
  const input = command.template;
  if (!uuid(input?.id)) invalid("Use a valid template ID.");
  const id = input.id;
  const index = state.templates.findIndex((t) => t.id === id);
  const original = state.templates[index];
  const name = text(input.name, 80, "the template name");
  const vendor = directoryName(team, "vendors", input.vendorId, input.vendor);
  const steps = validateSteps(input.steps, team, true);
  const draft = !name || !steps.length || steps.some((s) => !s.label);
  const archived = input.archived === true;
  const template = {
    id,
    name,
    vendorId: vendor.id,
    vendor: vendor.name,
    steps,
    draft,
    archived,
    createdAt: original?.createdAt ?? now,
    updatedAt: now,
  };
  if (original) state.templates[index] = template;
  else state.templates.push(template);
  return { templateId: id };
}
