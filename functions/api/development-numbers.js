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

// Check both directions: a draft reserves the base and its visible -Dev label.
// Draft changes share the workspace revision, library changes use revisionsSQL.
export async function reserveDrafts(db, owner, data, command) {
  const space =
    command.action === "create"
      ? data.spaces[0]
      : data.spaces.find((s) => s.id === command.space);
  const pending = space.items.filter(
    (p) =>
      !p.ref &&
      !p.details &&
      !space.releases.some((r) => r.parts.some((x) => x.version === p.version)),
  );
  if (!pending.length) return null;
  if (!(await projectEngineSchemaReady(db)))
    throw Object.assign(
      Error("Open Parts to initialize numbering and retry."),
      { status: 409 },
    );
  const [library, versions] = await db.batch([
    ownerPartNumberReservations(db, owner),
    db.prepare(revisionsSQL).bind(owner),
  ]);
  const taken = library.results.map((r) => r.part_number.trim());
  // Legacy production numbers may already include the visible suffix.
  const unavailable = taken
    .filter((n) => /-dev$/i.test(n) && n.length > 4)
    .map((n) => n.slice(0, -4));
  for (const w of data.spaces)
    for (const p of w.items)
      if (p.details)
        taken.push(p.details.part_number, p.details.part_number + "-Dev");
  for (const p of pending) {
    const explicit =
      command.action === "add"
        ? p === space.items.at(-1)
        : command.action === "create" && !command.space && p.root;
    const setup = explicit ? command.details : p.setup;
    const manual = explicit && command.assignNumber === false;
    const number = manual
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
    const used = new Set(taken.map(projectNumberKey));
    if (
      used.has(projectNumberKey(number)) ||
      used.has(projectNumberKey(number + "-Dev"))
    )
      throw Object.assign(
        Error("That part number is already reserved. Choose another number."),
        { status: 409 },
      );
    try {
      p.details = normalizeCustomItem({
        ...setup,
        name: p.name,
        part_number: number,
        fields: setup?.fields ?? { supply: "made" },
      });
      checkManualNumber({ prefix: "IT", digits: 4 }, p.details, null);
    } catch (error) {
      throw Object.assign(error, { status: 400 });
    }
    if (explicit && command.workshop) p.workshop = command.workshop;
    delete p.setup;
    p.devRevision = 1;
    taken.push(number, number + "-Dev");
  }
  return versions.results[0].versions;
}
