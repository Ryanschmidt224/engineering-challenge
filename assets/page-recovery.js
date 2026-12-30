// The document may have been opened just before a deploy retired its scripts.
// Keep this first deferred script independent of the application it checks.
(() => {
  const events = new AbortController();
  const options = { capture: true, signal: events.signal };
  let failed = false;
  let touched = false;
  for (const event of ["input", "click", "submit"])
    document.addEventListener(
      event,
      () => {
        touched = true;
      },
      options,
    );
  document.addEventListener(
    "error",
    (event) => {
      // Only the document's own startup scripts count. An image or an
      // optional editor failing later must never discard a working page.
      if (
        event.target instanceof HTMLScriptElement &&
        event.target.src &&
        new URL(event.target.src).origin === location.origin
      )
        failed = true;
    },
    options,
  );
  document.addEventListener(
    "DOMContentLoaded",
    () => {
      events.abort();
      // Some browsers retain an empty stylesheet object after a 404. Verify
      // the shared theme actually applied before considering the page ready.
      const styled = getComputedStyle(
        document.documentElement,
      ).getPropertyValue("--color-page");
      if (!failed && window.BSUI && styled) return;

      // A reload is not a new navigation. Retry once, preserving the full
      // address (including the selected tab), then let the user decide.
      if (
        !touched &&
        performance.getEntriesByType("navigation")[0]?.type === "navigate"
      ) {
        location.reload();
        return;
      }
      const notice = document.createElement("div");
      notice.setAttribute("role", "alert");
      notice.style.cssText =
        "padding:1rem;background:white;color:#18334d;font:16px system-ui";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = "Reload page";
      retry.onclick = () => location.reload();
      notice.append("Some page files could not load. ", retry);
      document.body.prepend(notice);
    },
    { once: true },
  );
})();
