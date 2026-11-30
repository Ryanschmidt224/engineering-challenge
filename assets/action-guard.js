import { activity } from "./activity-feedback.js";
const button = (...args) => window.BSUI.button(...args);
export function guardAction(control, container, check) {
  const feedback = activity("Checking linked items…"),
    retry = button("Retry check");
  let allowed = false,
    disposed = false,
    checking = false;
  retry.hidden = true;
  container.append(feedback.root, retry);
  async function run() {
    if (checking || disposed) return;
    checking = true;
    allowed = false;
    control.disabled = true;
    retry.hidden = true;
    feedback.update("Checking linked items…", true);
    try {
      const result = await check();
      if (disposed) return;
      allowed = result.allowed === true;
      control.disabled = !allowed;
      feedback.update(
        allowed
          ? ""
          : result.reason ||
              "Cannot delete because other items or saved revisions use this item. Archive it instead.",
      );
    } catch (error) {
      if (!disposed) {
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
  control.disabled = true;
  retry.onclick = () => void run();
  void run();
  return {
    ready: () => allowed && !disposed,
    dispose: () => {
      disposed = true;
    },
  };
}
