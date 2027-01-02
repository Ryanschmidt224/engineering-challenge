import {
  allocatePartNumber,
  normalizeCustomItem,
  projectNumberKey,
} from "../../assets/project-item-model.js";
import { checkManualNumber } from "../../assets/project-numbering.js";
import {
  ownerPartNumberReservations,
  revisionsSQL,
} from "./project-part-numbers.js";
import { projectEngineSchemaReady } from "./project-engine-migrations.js";

import { retirementKey } from "./retired-numbers.js";
import { guard, referenced, validPrefix } from "./development-history.js";
async function pool(db, owner, data, refs = []) {
  guard(
    await projectEngineSchemaReady(db),
    "Open Parts to initialize numbering and retry.",
    409,
  );
  // Resolve links and number availability in the same snapshot. A client
  // supplies only a company ID, never an authoritative name or part type.
  const [library, versions, linked] = await db.batch([
    ownerPartNumberReservations(db, owner),
    db.prepare(revisionsSQL).bind(owner),
    ...(refs.length
      ? [
          db
            .prepare(
              `SELECT c.part_id AS id, i.name, i.is_assembly
      FROM engine_company_parts c
      JOIN engine_projects p ON p.id=c.storage_id
      JOIN engine_items i ON i.project_id=c.storage_id AND i.id=c.item_id
      WHERE p.owner_id=? AND p.restore_job_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)
      AND c.part_id IN (SELECT value FROM json_each(?))
      AND EXISTS (SELECT 1 FROM engine_occurrences o WHERE o.project_id=i.project_id
        AND o.item_id=i.id AND o.removed_at IS NULL)`,
            )
            .bind(owner, JSON.stringify(refs.map((p) => p.ref))),
        ]
      : []),
  ]);
  if (refs.length) {
    const records = new Map(linked.results.map((r) => [r.id, r]));
    for (const p of refs) {
      const record = records.get(p.ref);
      guard(
        record,
        "One of the selected parts is no longer available. Review the selection.",
        409,
      );
      p.name = record.name;
      p.assembly = !!record.is_assembly;
    }
  }
  const taken = library.results.map((r) => r.part_number.trim());
  for (const record of data.retired || [])
    if (!record.reissued)
      taken.push(record.number, retirementKey(record.number));
  for (const archived of data.archives || [])
    for (const part of archived.numbers)
      taken.push(part.number, retirementKey(part.number));
  for (const w of data.spaces) {
    taken.push(...(w.held || []));
    for (const p of referenced(w))
      if (p.details) taken.push(p.details.part_number);
    for (const r of w.releases)
      for (const p of r.parts) if (p.number) taken.push(p.number);
  }
  // Strip the suffix before canonicalizing so HP0100-Dev blocks HP100.
  const unavailable = taken
    .filter((n) => /-dev$/i.test(n) && n.length > 4)
    .map((n) => n.slice(0, -4));
  return { taken, unavailable, versions: versions.results[0].versions };
}
function series(prefix, assemblies, taken, unavailable) {
  guard(validPrefix(prefix), "Use one to six letters for the part prefix.");
  const used = new Set([...taken, ...unavailable].map(projectNumberKey));
  // First free in each range, not max + 1. A restart may interleave copies
  // of both types, so return results in the caller's row order.
  let assembly = 1,
    part = 100;
  return assemblies.map((isAssembly) => {
    let n = isAssembly ? assembly : part;
    // Skip compact legacy numbers as well as both hyphenated spellings.
    while (
      ["", "-", " - "].some((sep) =>
        used.has(projectNumberKey(prefix + sep + n)),
      )
    )
      n++;
    guard(
      !isAssembly || n < 100,
      "No room for that many assemblies in 001–099. Choose another prefix or reserve fewer assemblies.",
    );
    if (isAssembly) assembly = n + 1;
    else part = n + 1;
    return prefix + " - " + String(n).padStart(3, "0");
  });
}
export async function previewNumbers(db, owner, data, cmd) {
  const { count, assemblyCount = 0 } = cmd;
  guard(
    Number.isInteger(count) &&
      count >= 0 &&
      count <= 500 &&
      Number.isInteger(assemblyCount) &&
      assemblyCount >= 0 &&
      assemblyCount <= count,
    "Choose up to 500 numbers and check the assembly quantity.",
  );
  const types =
    cmd.assemblies ??
    Array.from({ length: count }, (_, i) => i < assemblyCount);
  guard(
    Array.isArray(types) &&
      types.length === count &&
      types.every((a) => typeof a === "boolean"),
    "Check the reservation types.",
  );
  if (!count) return { numbers: [] };
  const { taken, unavailable } = await pool(db, owner, data);
  return { numbers: series(cmd.prefix, types, taken, unavailable) };
}

// Check both directions: a draft reserves the base and its visible -Dev label.
// Draft changes share the workspace revision, library changes use revisionsSQL.
export async function reserveDrafts(db, owner, data, command) {
  const space =
    command.action === "create" || command.action === "collection"
      ? data.spaces[0]
      : data.spaces.find((s) => s.id === command.space);
  const pending = space.items.filter(
    (p) =>
      !p.ref &&
      !p.details &&
      !space.releases.some((r) => r.parts.some((x) => x.version === p.version)),
  );
  const refs = space.items.filter((p) => p.ref && !p.name);
  if (!pending.length && !refs.length) return null;
  const { taken, unavailable, versions } = await pool(db, owner, data, refs);
  const types = pending.filter((p) => p.allocate).map((p) => !!p.assembly);
  const ids = types.length
    ? series(command.prefix, types, taken, unavailable)
    : [];
  if (types.length) {
    guard(
      Array.isArray(command.numbers) &&
        JSON.stringify(ids) === JSON.stringify(command.numbers),
      "The available numbers changed. Preview again.",
      409,
    );
    space.prefix = command.prefix;
  }
  // Reserve the entire batch before allocating a replacement assembly root.
  taken.push(...ids);
  const used = new Set([...taken, ...unavailable].map(projectNumberKey));
  for (const code of taken) {
    if (/^[A-Z]{1,6} - \d+$/i.test(code))
      for (const sep of ["", "-"])
        used.add(projectNumberKey(code.replace(" - ", sep)));
  }
  for (const p of pending) {
    const explicit =
      command.action === "add"
        ? p === space.items.at(-1)
        : command.action === "create" && !command.space && p.root;
    const setup = explicit ? command.details : p.setup;
    const manual = explicit && command.assignNumber === false;
    const number = p.allocate
      ? ids.shift()
      : manual
        ? String(setup?.part_number ?? "")
            .trim()
            .replace(/-dev$/i, "")
            .trim()
            .toUpperCase()
        : p.assembly || (space.collection && !explicit)
          ? series(space.prefix || "IT", [!!p.assembly], taken, unavailable)[0]
          : allocatePartNumber(
              {},
              [...taken, ...unavailable],
              false,
              "general",
            );
    if (
      manual &&
      (data.retired || []).some(
        (r) => !r.reissued && retirementKey(r.number) === retirementKey(number),
      )
    )
      throw Object.assign(
        Error(
          "This number is retired. Choose another or review Retired part numbers.",
        ),
        { status: 409 },
      );
    if (!number || number.length > 76 || /-dev$/i.test(number))
      throw Object.assign(
        Error("Enter a base part number of up to 76 characters."),
        { status: 400 },
      );
    if (
      (!p.allocate && used.has(projectNumberKey(number))) ||
      used.has(projectNumberKey(number + "-Dev"))
    )
      throw Object.assign(
        Error("That part number is already reserved. Choose another number."),
        { status: 409 },
      );
    try {
      p.details = normalizeCustomItem({
        ...setup,
        ...(p.assembly && { is_assembly: true }),
        name: p.name || "Reserved " + number,
        part_number: number,
        fields: setup?.fields ?? { supply: "made" },
      });
      checkManualNumber({ prefix: "IT", digits: 4 }, p.details, null);
    } catch (error) {
      throw Object.assign(error, { status: 400 });
    }
    if (explicit && command.workshop) p.workshop = command.workshop;
    delete p.setup;
    delete p.allocate;
    p.devRevision = 1;
    used.add(projectNumberKey(number));
    used.add(projectNumberKey(number + "-Dev"));
    taken.push(number, number + "-Dev");
  }
  return versions;
}
