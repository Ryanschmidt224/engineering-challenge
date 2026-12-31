import { contextMenu } from "./context-menu.js";

export function userMenu(
  menuButton,
  account,
  user,
  customize,
  showPins,
  togglePins,
  onClose,
) {
  return contextMenu(
    menuButton,
    null,
    [
      { label: account.textContent || "Account", run: () => account.click() },
      { label: "My settings", href: "/items.html?view=my-settings" },
      ...(user?.teamMember
        ? []
        : [{ label: "Website settings", href: "/website-settings.html" }]),
      { label: "Tasks", href: "/tasks.html?view=tasks" },
      { label: "Edit pins", run: () => customize("edit") },
      {
        label: showPins ? "Hide pin controls" : "Show pin controls",
        run: togglePins,
      },
      { label: "Resources", run: () => customize("resources") },
      { label: "Departments", href: "/departments.html" },
    ],
    { label: "Account menu", onClose },
  );
}

// Pin editing is opt-in. Mount buttons before assigning their current state.
export function pinControls(flow, showPins, id, pagePin) {
  for (const a of flow.querySelectorAll(
    ".ui-section-nav a[data-destination]:not([data-parent-tab])",
  )) {
    if (
      !showPins ||
      document.querySelector(
        ".register-tab [data-page-pin='" + a.dataset.destination + "']",
      ) ||
      a.dataset.destination === id
    ) {
      a.removeAttribute("aria-label");
      a.querySelector(".ui-pin-toggle")?.remove();
      continue;
    }
    if (!a.querySelector(".ui-pin-toggle")) {
      a.setAttribute("aria-label", a.textContent);
      const b = pagePin(a.dataset.destination);
      b.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      a.append(b);
    }
  }
}
