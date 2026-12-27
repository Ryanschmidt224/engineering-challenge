import { isCadFileName } from "./cad-link-model.js";
import { normalizeRecordDate } from "./project-record-model.js";

// Marker for an archived copy only. The download handler always sends a
// non-executable attachment. Editing a shared URL cannot replace this object.
export const vendorCopyType = "application/vnd.buildingschmidt.cad-copy";
export const vendorFileLimit = 20;

export function checkVendorFile(name, size) {
  if (
    !name ||
    name.length > 240 ||
    /[\x00-\x1f\x7f\\/]/.test(name) ||
    (!isCadFileName(name) &&
      !/\.(pdf|zip|sat|parasolid|mcam|mcamx|mcx)$/i.test(name))
  )
    throw Error("Select CAD, PDF or ZIP files with valid file names.");
  if (size !== undefined && (!size || size > 20 * 1024 * 1024))
    throw Error("Each file must contain data and be at most 20 MB.");
}

export function normalizeCadSend(data) {
  const value = (key, label, limit, required = true) => {
    const text = data[key] ?? "";
    if (
      typeof text !== "string" ||
      text.length > limit ||
      (required && !text.trim()) ||
      text.includes("\0")
    )
      throw Error("Check " + label + " (up to " + limit + " characters).");
    return text.trim();
  };
  const sent = normalizeRecordDate(data.sent);
  // The local calendar may already have reached tomorrow in UTC+14.
  if (
    !sent ||
    sent > new Date(Date.now() + 14 * 3600000).toISOString().slice(0, 10)
  )
    throw Error("Enter the date the files were sent.");
  return {
    sent,
    vendor: value("vendor", "vendor", 160),
    revision: value("revision", "revision", 40),
    sender: value("sender", "sent by", 120),
    po: value("po", "PO number", 80, false),
    notes: value("notes", "notes", 2000, false),
  };
}

// Some neutral model formats can be archived even without a local opener.
export const isCadModelName = (name) =>
  isCadFileName(name) || /\.(sat|parasolid)$/i.test(name);
// Preview and save use the shop's calendar day. The server chooses the
// commit timestamp, so a midnight boundary can change the final name.
export function archivedName(original, revision, createdAt) {
  const dot = original.lastIndexOf(".");
  const date = new Date(createdAt)
    .toLocaleDateString("en-US", {
      timeZone: "America/Phoenix",
      year: "numeric",
      month: "short",
      day: "2-digit",
    })
    .replace(",", "")
    .replaceAll(" ", "_");
  const name =
    original.slice(0, dot) +
    " Rev " +
    revision +
    " " +
    date +
    original.slice(dot);
  checkVendorFile(name);
  return name;
}
