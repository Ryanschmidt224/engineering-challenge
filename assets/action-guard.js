import { activity } from "./activity-feedback.js";
const button = (...args) => window.BSUI.button(...args);
export function guardAction(control, container, check) {
  const label = control.textContent;
  const feedback = activity("Checking linked items…"),
    retry = button("Retry check");
  feedback.root.id = "delete-check-" + crypto.randomUUID();
  control.setAttribute(
    "aria-describedby",
    [control.getAttribute("aria-describedby"), feedback.root.id]
      .filter(Boolean)
      .join(" "),
  );
  function pending() {
    control.disabled = true;
    control.classList.add("ui-button--unavailable");
    control.textContent = "Checking…";
  }
  function unavailable() {
    const ns = "http://www.w3.org/2000/svg",
      icon = document.createElementNS(ns, "svg"),
      circle = document.createElementNS(ns, "circle"),
      line = document.createElementNS(ns, "path");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("focusable", "false");
    circle.setAttribute("cx", "12");
    circle.setAttribute("cy", "12");
    circle.setAttribute("r", "9");
    line.setAttribute("d", "m6 6 12 12");
    icon.append(circle, line);
    control.disabled = true;
    control.classList.add("ui-button--unavailable");
    control.replaceChildren(
      icon,
      document.createTextNode("Delete unavailable"),
    );
  }
  let allowed = false,
    disposed = false,
    checking = false;
  retry.hidden = true;
  container.append(feedback.root, retry);
  async function run() {
    if (checking || disposed) return;
    checking = true;
    allowed = false;
    pending();
    retry.hidden = true;
    feedback.update("Checking linked items…", true);
    try {
      const result = await check();
      if (disposed) return;
      allowed = result.allowed === true;
      if (allowed) {
        control.classList.remove("ui-button--unavailable");
        control.textContent = label;
        control.disabled = false;
      } else unavailable();
      feedback.update(
        allowed
          ? ""
          : result.reason ||
              "Cannot delete because other items or saved revisions use this item. Archive it instead.",
      );
    } catch (error) {
      if (!disposed) {
        unavailable();
        feedback.update(
          "Cannot check linked items right now. " +
            (error.message ? error.message + " " : "") +
            "Retry the check.",
        );
        retry.hidden = false;
      }
    } finally {
      checking = false;
    }
  }
  retry.onclick = () => void run();
  void run();
  return {
    ready: () => allowed && !disposed,
    dispose: () => {
      disposed = true;
    },
  };
}
