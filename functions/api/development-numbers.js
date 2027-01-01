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

import { guard } from "./development-history.js";
async function pool(db, owner, data) {
  guard(
    await projectEngineSchemaReady(db),
    "Open Parts to initialize numbering and retry.",
    409,
  );
  const [library, versions] = await db.batch([
    ownerPartNumberReservations(db, owner),
    db.prepare(revisionsSQL).bind(owner),
  ]);
  const taken = library.results.map((r) => r.part_number.trim());
  for (const w of data.spaces) {
    taken.push(...(w.held || []));
    for (const p of w.items) if (p.details) taken.push(p.details.part_number);
  }
  // Canonicalize before stripping the suffix so HP0100-Dev blocks HP100.
  const unavailable = taken
    .filter((n) => /-dev$/i.test(n) && n.length > 4)
    .map((n) => n.slice(0, -4));
  return { taken, unavailable, versions: versions.results[0].versions };
}
function series(prefix, count, taken, unavailable) {
  guard(
    typeof prefix === "string" && /^[A-Z]{1,6}$/.test(prefix),
    "Use one to six letters for the part prefix.",
  );
  guard(
    Number.isInteger(count) && count > 0 && count <= 500,
    "Choose 1–500 numbers.",
  );
  const used = new Set([...taken, ...unavailable].map(projectNumberKey));
  const result = [];
  for (let i = prefix === "IT" ? 1000 : 100; result.length < count; i++)
    if (!used.has(prefix + i)) result.push(prefix + i);
  return result;
}
export async function previewNumbers(db, owner, data, cmd) {
  const { taken, unavailable } = await pool(db, owner, data);
  return { numbers: series(cmd.prefix, cmd.count, taken, unavailable) };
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
  if (!pending.length) return null;
  const { taken, unavailable, versions } = await pool(db, owner, data);
  const count = pending.filter((p) => p.allocate).length;
  const ids = count ? series(command.prefix, count, taken, unavailable) : [];
  if (count) {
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
        : allocatePartNumber({}, [...taken, ...unavailable], false, "general");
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
