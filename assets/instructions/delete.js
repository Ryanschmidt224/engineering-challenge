import { editable } from "../project-editors.js";
import { node } from "../workshop-ui.js";
import { requestResult } from "../request-result.js";
export function deleteStepControl(ctx, step) {
  const control = window.BSUI.button(
    "Delete step",
    () => {
      const editor = editable(
        ctx,
        "Permanently delete step",
        "Delete step",
        () => ({ title: step.title }),
        (data, revision) =>
          ctx.client.write(
            ctx.projectId,
            "/steps/" + step.id + "/delete",
            "POST",
            data,
            revision,
          ),
        { confirmation: true },
      );
      editor.fields.append(
        node(
          "p",
          'Permanently delete "' +
            step.title +
            '"? This cannot be undone. Older backups may retain earlier copies.',
        ),
      );
      editor.saveButton.classList.add("ui-button--danger");
    },
    { variant: "quiet", small: true },
  );
  control.disabled = true;
  control.title =
    "Checking whether other items or saved revisions use this step…";
  control.bsMenuLoad = async () => {
    const result = await requestResult(
      "/api/project-engine/projects/" +
        ctx.projectId +
        "/steps/" +
        step.id +
        "/delete-preview",
      { credentials: "same-origin", cache: "no-store" },
    );
    const current = result.revision === ctx.client.state.project.revision;
    control.disabled = !result.allowed || !current;
    control.title = !current
      ? "The project changed. Reload before deleting."
      : result.reason;
    return { disabled: control.disabled, title: control.title };
  };
  return control;
}
