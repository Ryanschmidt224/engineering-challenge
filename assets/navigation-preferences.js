import { readPreference } from "./browser-preferences.js";
import { pageById } from "./navigation-pages.js";

const endpoint = "/api/project-engine/directory-layout?directory=navigation";
let pending;

async function request(previous, layout) {
  const saving = !!previous;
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
  if (response.status === 409)
    throw Error(
      "Your account or navigation changed elsewhere. Reload and try again.",
    );
  if (!response.ok) throw Error(unavailable);
  const { account, user, revision, layout: saved } = await response.json();
  if (
    !account ||
    account !== user?.id ||
    (saving && account !== previous.account)
  )
    throw Error("Your account changed. Reload and try again.");

  // A saved null is an explicit reset. Only adopt a legacy browser home for
  // an account with no saved layout, so another device cannot undo a reset.
  let home = saved?.home ?? null;
  if (!saved) {
    const legacy =
      "department-" + readPreference("bs-department-home." + account);
    if (pageById.has(legacy)) home = legacy;
  }
  return { account, user, revision, home, pins: saved?.pins ?? null };
}

export function loadNavigationPreferences() {
  // Departments and the shared header can start simultaneously. Reuse only
  // that read, so returning to a page refreshes account and home changes.
  return (pending ??= request().finally(() => {
    pending = null;
  }));
}

export async function saveNavigationPreferences(previous, changes) {
  const { pins, home } = { ...previous, ...changes };
  const saved = await request(previous, { pins, home });
  window.dispatchEvent(
    new CustomEvent("navigation-preferences-changed", { detail: saved }),
  );
  return saved;
}
