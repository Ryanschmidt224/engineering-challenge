import { filename } from "./development-wizard.js";

// Export only document data. The Windows operator chooses local templates
// and a destination. No paths, commands or executable content come from the job.
export function cadJob(items) {
  const documents = [];
  const seen = new Set();
  for (const p of items) {
    if (p.ref || p.published || p.reserved || !p.details || !p.name) continue;
    const number = p.details.part_number;
    const revision = p.devRevision ?? 1;
    if (
      typeof number !== "string" ||
      !/^[A-Z0-9_-]{1,76}$/.test(number) ||
      /-DEV$/i.test(number) ||
      !Number.isInteger(revision) ||
      revision < 1 ||
      revision > 999999999
    )
      throw Error("Check the development number and revision.");
    if (
      typeof p.name !== "string" ||
      p.name.length > 100 ||
      /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(p.name)
    )
      throw Error("Check the name for " + number + ".");
    const name = p.name.trim();
    if (!name) continue;
    const file = filename({ ...p, name });
    if (!/[.]SLD(PRT|ASM)$/.test(file))
      throw Error("Check the file name for " + number + ".");
    // Match the reservation pool even when a legacy number has extra padding.
    const key = number.replace(/(\d+)$/, (digits) =>
      digits.replace(/^0+(?=\d)/, ""),
    );
    if (seen.has(key))
      throw Error("Duplicate SOLIDWORKS number " + number + ".");
    seen.add(key);
    documents.push({
      number,
      file,
      revision: "X" + revision,
      type: p.assembly || p.details.is_assembly ? "assembly" : "part",
      name,
    });
  }
  if (!documents.length) throw Error("Choose a named reservation.");
  if (documents.length > 500) throw Error("Choose up to 500 documents.");
  return { format: "BuildingSchmidt-CAD-1", documents };
}
export function createCadFiles(_data, items) {
  const job = cadJob(items);
  const blob = new Blob([JSON.stringify(job, null, 2)], {
    type: "application/json",
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "BuildingSchmidt-" + job.documents[0].number + ".bscad";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
