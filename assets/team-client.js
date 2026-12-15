import { resolveEntry } from "./manufacturing/workflow.js";
import { requestResult } from "./request-result.js";

// A directory read is shared only with concurrent callers. Returning to a
// project must pick up changes made by the owner on another device.
const marker = "buildingschmidt:team-changed";
let pending;
const valid = (data) =>
  typeof data?.revision === "string" &&
  Array.isArray(data.people) &&
  Array.isArray(data.vendors);
const options = { cache: "no-store", credentials: "same-origin" };

export function getTeam() {
  if (!pending) {
    const request = requestResult("/api/team", options, { valid })
      // A write or another tab may have invalidated this read mid-flight.
      .then((data) => (pending === request ? data : getTeam()))
      .finally(() => {
        if (pending === request) pending = null;
      });
    pending = request;
  }
  return pending;
}

export async function updateTeam(directory, change) {
  const result = await requestResult(
    "/api/team",
    {
      ...options,
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...change, expectedRevision: directory.revision }),
    },
    {
      valid: (data) =>
        valid(data) &&
        (change.action !== "invite" ||
          (typeof data.inviteUrl === "string" && data.inviteUrl.length > 0)),
    },
  );
  pending = null;
  // Only send an invalidation marker to other tabs. In particular, the
  // one-time invitation URL never goes into browser storage or event detail.
  try {
    localStorage.setItem(marker, result.revision);
  } catch {}
  return result;
}

if (typeof window !== "undefined")
  window.addEventListener("storage", (event) => {
    if (event.key !== marker) return;
    pending = null;
    window.dispatchEvent(new Event("bs-team-changed"));
  });

export function findTeamName(directory, kind, name) {
  return resolveEntry(directory?.[kind] || [], null, name);
}

// Manufacturing's Enter new name also resolves a person saved in another
// tab. A former name identifies the same person, never a second account.
export async function addTeamName(kind, name) {
  const current = await getTeam();
  let row = findTeamName(current, kind, name);
  if (!row) {
    try {
      const next = await updateTeam(current, {
        action: "add",
        kind,
        name: name.trim(),
      });
      row =
        next[kind].find((item) => item.id === next.addedId) ||
        findTeamName(next, kind, name);
    } catch (error) {
      if (error.status !== 409 && !error.uncertain) throw error;
      row = findTeamName(await getTeam(), kind, name);
      if (!row) throw error;
    }
  }
  if (!row) throw Error("Could not confirm the new name. Please try again.");
  if (row.archived)
    throw Error(
      "Restore " + row.name + " in Website settings before assigning work.",
    );
  return row;
}
