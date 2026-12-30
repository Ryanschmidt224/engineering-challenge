import { itemIcon } from "./item-icon.js";
import { activity } from "./activity-feedback.js";

// Open and focus synchronously so the phone keyboard appears and the first
// keystrokes are captured while the optional search module downloads.
export function siteSearch(getPages) {
  const button = document.createElement("button");
  button.className = "ui-button ui-search-button";
  button.type = "button";
  button.title = "Search (Ctrl or ⌘ + K)";
  button.setAttribute("aria-label", "Search BuildingSchmidt");
  button.setAttribute("aria-keyshortcuts", "Control+k Meta+k");
  button.setAttribute("aria-haspopup", "dialog");
  button.append(itemIcon("search"));
  button.onclick = async () => {
    if (document.querySelector("dialog:modal")) return;
    const dialog = document.createElement("dialog"),
      bar = document.createElement("div"),
      input = document.createElement("input"),
      close = document.createElement("button"),
      status = activity("Opening search…");
    dialog.className = "bs-dialog ui-site-search";
    dialog.setAttribute("aria-label", "Search BuildingSchmidt");
    bar.className = "ui-directory-toolbar";
    input.type = "search";
    input.className = "ui-control";
    input.placeholder = "Search pages and records";
    input.setAttribute("aria-label", input.placeholder);
    input.autocomplete = "off";
    close.className = "ui-button";
    close.type = "button";
    close.textContent = "Close";
    close.onclick = () => dialog.close();
    bar.append(input, close);
    dialog.append(bar, status.root);
    const dismiss = () => dialog.close();
    // Returning to a shared workstation must never restore a previous
    // account’s open results from the browser’s back-forward cache.
    window.addEventListener("pagehide", dismiss);
    window.addEventListener("bs:owner-session-changed", dismiss);
    dialog.addEventListener("close", () => {
      window.removeEventListener("pagehide", dismiss);
      window.removeEventListener("bs:owner-session-changed", dismiss);
      dialog.remove();
    });
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog || e.target.closest("a")) dialog.close();
    });
    dialog.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        dialog.close();
      }
    });
    document.body.append(dialog);
    dialog.showModal();
    input.focus();
    try {
      const { initSearch } = await import("./site-search-dialog.js");
      if (dialog.open) initSearch(dialog, input, status, getPages);
    } catch {
      status.update("Search could not open. Reload and try again.");
    }
  };
  document.addEventListener("keydown", (e) => {
    if (
      !e.defaultPrevented &&
      (e.ctrlKey || e.metaKey) &&
      !e.shiftKey &&
      !e.altKey &&
      e.key.toLowerCase() === "k" &&
      !document.querySelector("dialog:modal")
    ) {
      e.preventDefault();
      button.click();
    }
  });
  return button;
}
