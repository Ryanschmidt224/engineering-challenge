import { requestResult } from "./request-result.js";
export function catalogUnusedDeleteControl({
  api,
  kind,
  id,
  name,
  revision,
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
      if (running || button.getAttribute("aria-disabled") === "true") return;
      running = true;
      try {
        await prepare();
        const status = await check();
        if (!status.allowed) return;
        if (
          !(await window.BSDialogs.confirm(
            'Permanently delete "' +
              (typeof name === "function" ? name() : name || kind) +
              '"? This cannot be undone. Older backups may retain earlier copies.',
            { title: label, confirmLabel: label, danger: true },
          ))
        )
          return;
        button.disabled = true;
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
        running = false;
        if (button.isConnected) {
          button.disabled = false;
          void recheck();
        }
      }
    },
    { variant: "quiet", small: true },
  );
  button.setAttribute("aria-disabled", "true");
  button.title = "Checking linked items…";
  async function check() {
    if (!Number.isInteger(currentRevision())) {
      button.setAttribute("aria-disabled", "true");
      button.title = "Save this item before deleting it.";
      return { allowed: false };
    }
    const status = await requestResult(
      api + "?" + new URLSearchParams({ delete_preview: kind, id }),
      { credentials: "same-origin", cache: "no-store" },
    );
    const matches = status.revision === currentRevision();
    button.setAttribute("aria-disabled", String(!status.allowed || !matches));
    button.title = matches
      ? status.reason
      : "This item changed. Reload before deleting.";
    button.setAttribute("aria-description", button.title);
    return { ...status, allowed: status.allowed && matches };
  }
  async function recheck() {
    try {
      await check();
    } catch {
      button.setAttribute("aria-disabled", "true");
      button.title =
        "Cannot check linked items right now. Reload and try again.";
    }
  }
  button.addEventListener("mouseenter", () => {
    if (!running) void recheck();
  });
  button.addEventListener("focus", () => {
    if (!running) void recheck();
  });
  queueMicrotask(() => {
    if (button.isConnected) void recheck();
  });
  return button;
}
export function linkedDeleteControl(
  label,
  reason = "Cannot delete because this item has saved connections.",
) {
  const button = window.BSUI.button(label, () => {}, {
    variant: "quiet",
    small: true,
  });
  button.disabled = true;
  button.title = reason;
  button.setAttribute("aria-description", button.title);
  return button;
}
