import { node } from "./workshop-ui.js";

const url = "/api/project-engine/my-parts";
const key = "bs-list-profile";

// This tab remembers a view into the owner's lists. Every write uses the
// profile returned with the original data, even if another tab switches.
function remember(value) {
  try {
    if (value === "owner") sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}
function current() {
  try {
    return sessionStorage.getItem(key) || "owner";
  } catch {
    return "owner";
  }
}

async function request(profile, options) {
  const response = await fetch(
    url + "?profile=" + encodeURIComponent(profile),
    {
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
      ...options,
    },
  );
  const data = await response.json().catch(() => null);
  if (
    !response.ok ||
    !data?.account ||
    (profile !== data.profile && !(data.signedInProfile && !options)) ||
    !Array.isArray(data.profiles) ||
    !data.profiles.some((p) => p.id === data.profile) ||
    !Array.isArray(data.parts) ||
    !Array.isArray(data.collections)
  ) {
    const error = Error(
      data?.error || "Your personal lists couldn't be loaded or saved.",
    );
    error.conflict = [404, 409].includes(response.status);
    error.missing = response.status === 404;
    throw error;
  }
  return data;
}

export async function loadPersonalLists() {
  const profile = current();
  try {
    return await request(profile);
  } catch (e) {
    // A person may have been archived. Only a confirmed missing profile
    // can return to the owner. A network error must never look like a switch.
    if (profile === "owner" || !e.missing) throw e;
    remember("owner");
    return { ...(await request("owner")), unavailable: true };
  }
}

export const savePersonalLists = ({
  account,
  revision,
  parts,
  collections,
  profile,
}) =>
  request(profile, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account, revision, parts, collections, profile }),
  });

export function listProfile(personal, onProfile) {
  const label = node("label", "List profile", "list-profile");
  const select = node("select", "", "ui-control");
  select.setAttribute("aria-label", "List profile");
  for (const { id, name } of personal.profiles) {
    const suffix = id === "owner" && name !== "Owner" ? " (owner)" : "";
    select.add(new Option(name + suffix, id));
  }
  select.value = personal.profile;
  label.append(select);
  const notice = node(
    "span",
    personal.unavailable
      ? "Previous profile unavailable. Showing the owner’s lists."
      : "",
    "muted",
  );
  notice.setAttribute("role", "status");
  label.append(notice);
  select.onchange = () => {
    const next = select.value;
    select.value = personal.profile;
    if (!remember(next)) {
      notice.textContent = "Allow session storage to switch lists.";
      return;
    }
    if (onProfile) onProfile();
    else location.reload();
  };
  return { label, select };
}
