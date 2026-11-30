import { beginActivity } from "./activity-feedback.js";
import { requestResult } from "./request-result.js";
export function catalogUnusedDeleteControl({
  api,
  kind,
  id,
  name,
  revision,
  variant = "quiet",
  small = true,
  prepare = async () => {},
  onDeleted,
  onError,
}) {
  const label = "Delete " + (kind === "family" ? "template" : kind);
  const currentRevision = () =>
    typeof revision === "function" ? revision() : revision;
  let running = false;
  const button = window.BSUI.button(
    label,
    async () => {
      if (running) return;
      running = true;
      let finishActivity = () => {};
      try {
        let status;
        if (
          !(await window.BSDialogs.confirm(
            'Permanently delete "' +
              (typeof name === "function" ? name() : name || kind) +
              '"? This cannot be undone. Older backups may retain earlier copies.',
            {
              title: label,
              confirmLabel: label,
              danger: true,
              check: async () => {
                await prepare();
                status = await check();
                return status;
              },
            },
          ))
        )
          return;
        button.disabled = true;
        finishActivity = beginActivity(button, "Deleting…");
        await requestResult(
          api,
          {
            method: "POST",
            credentials: "same-origin",
            cache: "no-store",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              action: "delete_unused",
              entity: kind,
              id,
              expectedRevision: status.revision,
              confirmed: true,
            }),
          },
          { valid: (result) => result?.deleted === true },
        );
        await onDeleted();
      } catch (error) {
        onError(error.message);
      } finally {
        finishActivity();
        running = false;
        if (button.isConnected) {
          button.disabled = false;
        }
      }
    },
    { variant, small },
  );
  async function check() {
    if (!Number.isInteger(currentRevision())) {
      return { allowed: false, reason: "Save this item before deleting it." };
    }
    const status = await requestResult(
      api + "?" + new URLSearchParams({ delete_preview: kind, id }),
      { credentials: "same-origin", cache: "no-store" },
    );
    const matches = status.revision === currentRevision();
    return {
      ...status,
      allowed: status.allowed && matches,
      reason: matches
        ? status.reason
        : "This item changed. Reload before deleting.",
    };
  }
  return button;
}
export function linkedDeleteControl(
  label,
  reason = "Cannot delete because this item has saved connections.",
) {
  const button = window.BSUI.button(
    label,
    () => {
      void window.BSDialogs.confirm(reason, {
        title: label,
        confirmLabel: label,
        danger: true,
        check: async () => ({ allowed: false, reason }),
      });
    },
    { variant: "quiet", small: true },
  );
  return button;
}
