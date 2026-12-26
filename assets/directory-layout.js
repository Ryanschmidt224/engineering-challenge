// Each signed-in account has one layout per directory. Store the browser's
// pending edit as well so a reload during a save doesn't lose the last drag.
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function read(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

// A stale tab may have changed a different setting. Overlay only the keys the
// user changed here on the latest account copy, including individual widths.
function merge(current, before, next) {
  if (!current || !before) return next;
  const result = { ...current };
  for (const key of Object.keys(before)) if (!(key in next)) delete result[key];
  for (const [key, value] of Object.entries(next)) {
    if (same(value, before[key])) continue;
    result[key] =
      key === "columns" || key === "widths"
        ? merge(current[key], before[key], value)
        : value;
  }
  return result;
}

export async function loadDirectoryLayout(directory) {
  const endpoint =
    "/api/project-engine/directory-layout?directory=" + directory;
  const key = "bs-layout-v1-" + directory;
  const notice = document.createElement("div");
  notice.className = "muted";
  notice.setAttribute("role", "status");
  notice.hidden = true;
  async function get() {
    const response = await fetch(endpoint, {
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) throw Error("Layout unavailable");
    return response.json();
  }
  let server = await get().catch(() => null);
  // A failed first lookup leaves an unclaimed local copy. Keep using the
  // original browser settings until we can associate a layout with an account.
  const stored = read(key);
  const cache = stored?.account ? stored : null;
  let account = server?.account ?? cache?.account;
  const sameUser = !!account && cache?.account === account;
  const pending = sameUser && cache.pending;
  // Older versions stored settings on every render. Opening a browser
  // with the untouched defaults must not claim the first account layout.
  const migrate =
    ["parts", "projects"].includes(directory) && !cache && !server?.layout;
  const fallback = sameUser ? cache.layout : cache ? {} : null;
  const initial = pending
    ? merge(server?.layout, cache.before, cache.layout)
    : (server?.layout ?? fallback);
  let before,
    desired,
    busy = false;
  function store(dirty) {
    try {
      localStorage.setItem(
        key,
        JSON.stringify({
          account,
          layout: desired,
          pending: dirty,
          before: dirty ? before : undefined,
        }),
      );
      return true;
    } catch {
      return false;
    }
  }
  async function flush() {
    if (busy) return;
    busy = true;
    try {
      if (!server) server = await get();
      account ??= server.account;
      if (account && server.account !== account) throw Error("Account changed");
      let conflicts = 0;
      do {
        const sent = desired;
        const layout = merge(server.layout, before, sent);
        if (!same(layout, server.layout)) {
          const response = await fetch(endpoint, {
            method: "PUT",
            keepalive: true,
            signal: AbortSignal.timeout(10000),
            headers: {
              "Content-Type": "application/json",
              "X-Layout-Account": server.account,
            },
            body: JSON.stringify({ expectedRevision: server.revision, layout }),
          });
          if (!response.ok && response.status !== 409)
            throw Error("Layout save failed");
          const saved = await response.json();
          if (saved.account !== server.account) throw Error("Account changed");
          server = saved;
          if (response.status === 409) {
            if (++conflicts > 2) throw Error("Layout changed");
            continue;
          }
        }
        before = sent;
      } while (before !== desired);
      store(false);
      notice.hidden = true;
    } catch {
      const local = store(true);
      notice.textContent = local
        ? "Layout saved on this device only. "
        : "Layout could not be saved. ";
      notice.append(
        window.BSUI.button("Retry", flush, { variant: "quiet", small: true }),
      );
      notice.hidden = false;
      server = null;
    } finally {
      busy = false;
    }
  }
  return {
    get initial() {
      return desired ?? initial;
    },
    notice,
    // Only a layout snapshot enters this function. Never send selected records,
    // project searches, filter values or the current URL to the preferences API.
    remember(layout, customColumns) {
      if (same(desired, layout)) return;
      const first = !desired;
      desired = structuredClone(layout);
      if (first) {
        before = pending ? cache.before : desired;
        const importLayout =
          migrate &&
          (layout.view !== "details" ||
            !layout.thumbnails ||
            layout.grouped ||
            layout.preview !== matchMedia("(min-width: 1050px)").matches ||
            layout.width !== 28 ||
            Object.keys(layout.columns.widths).length ||
            customColumns());
        if (!importLayout && !pending) {
          store(false);
          return;
        }
      }
      store(true);
      void flush();
    },
  };
}
