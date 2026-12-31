import { readPreference } from "./browser-preferences.js";
import { pageById } from "./navigation-pages.js";

const endpoint = "/api/project-engine/directory-layout?directory=navigation";
let pending,
  session = 0;

// Some editors stay mounted across sign-in. An outstanding read, write or
// queued click from the old session must never repaint the new user's header.
window.addEventListener("bs:owner-session-changed", () => {
  session++;
  pending = null;
});

async function request(previous, layout) {
  const started = session;
  const saving = !!previous;
  const changed = "Your account changed. Reload and try again.";
  if (saving && previous.session !== session) throw Error(changed);
  const unavailable = saving
    ? "Could not save your navigation. Try again."
    : "Could not load your navigation. Try again.";
  let response;
  try {
    response = await fetch(endpoint, {
      credentials: "same-origin",
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
      ...(saving
        ? {
            method: "PUT",
            keepalive: true,
            headers: {
              "Content-Type": "application/json",
              "X-Layout-Account": previous.account,
            },
            body: JSON.stringify({
              expectedRevision: previous.revision,
              layout,
            }),
          }
        : {}),
    });
  } catch {
    throw Error(unavailable);
  }
  if (response.status === 401 || response.status === 403)
    throw Object.assign(Error("Sign in to customize navigation."), {
      status: response.status,
    });
  const conflict = saving && response.status === 409;
  if (!response.ok && !conflict) throw Error(unavailable);
  const { account, user, revision, layout: saved } = await response.json();
  if (
    started !== session ||
    !account ||
    account !== user?.id ||
    (saving && account !== previous.account)
  )
    throw Error(changed);

  // A saved null is an explicit reset. Only adopt a legacy browser home for
  // an account with no saved layout, so another device cannot undo a reset.
  let home = saved?.home ?? null;
  if (!saved) {
    const legacy =
      "department-" + readPreference("bs-department-home." + account);
    if (pageById.has(legacy)) home = legacy;
  }
  const next = {
    account,
    user,
    revision,
    home,
    pins: saved?.pins ?? null,
    session,
  };
  if (saving) {
    // A same-account 409 contains the authoritative layout. Refresh all
    // controls but let the person decide whether to repeat their change.
    window.dispatchEvent(
      new CustomEvent("navigation-preferences-changed", { detail: next }),
    );
    if (conflict)
      throw Object.assign(
        Error(
          "Your navigation changed elsewhere. Review the updated pins and try again.",
        ),
        { latest: next },
      );
  }
  return next;
}

export function loadNavigationPreferences() {
  // Departments and the shared header can start simultaneously. Reuse only
  // that read, so returning to a page refreshes account and home changes.
  const started = session;
  return (pending ??= request().finally(() => {
    if (started === session) pending = null;
  }));
}

export async function saveNavigationPreferences(previous, changes) {
  const { pins, home } = { ...previous, ...changes };
  return request(previous, { pins, home });
}
