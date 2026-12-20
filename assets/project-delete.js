import { beginActivity } from "./activity-feedback.js";
import { projectLabel } from "./project-identity.js";
import { node, field, actions } from "./workshop-ui.js";
const button = (...args) => window.BSUI.button(...args);
export function showProjectDeletion(ctx, project) {
  const dialog = ctx.dialog,
    form = node("form"),
    error = node("p", "", "error"),
    status = node("p", "", "muted"),
    operationId = project.deletion_operation_id || crypto.randomUUID(),
    expectedRevision = project.deletion_expected_revision || project.revision;
  let busy = false;
  const confirmationName = projectLabel(project);
  const nameMatches = () =>
    input.value === project.name || input.value === confirmationName;
  const name = field(
      "Type project name",
      "",
      () => {
        submit.disabled = !nameMatches();
      },
      { required: true, placeholder: confirmationName },
    ),
    input = name.querySelector("input");
  input.maxLength = Math.max(180, confirmationName.length);
  input.autocomplete = "off";
  const submit = button(
      project.deletion_state
        ? "Continue deletion"
        : "Permanently delete project",
      () => form.requestSubmit(),
      { variant: "danger" },
    ),
    cancel = button("Cancel", () => dialog.close());
  submit.disabled = true;
  error.setAttribute("role", "alert");
  status.setAttribute("role", "status");
  form.append(
    node(
      "p",
      "Permanently delete “" +
        projectLabel(project) +
        "”? This removes its parts, files, instructions, history and project backups from this website. It cannot be undone. Whole-site and downloaded backups may retain earlier copies until those backups are replaced.",
    ),
    node(
      "p",
      "Use Archive project to keep your parts. Permanent deletion is blocked when other projects, active records or production history still depend on them. Reusable Workshop templates/products and other projects stay separate.",
      "muted",
    ),
    name,
    node(
      "p",
      "Enter the project name, with or without the project number shown above.",
      "muted",
    ),
    error,
    status,
    actions(cancel, submit),
  );
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (busy || !nameMatches()) return;
    busy = true;
    submit.disabled = true;
    cancel.disabled = true;
    input.disabled = true;
    error.replaceChildren();
    const finishActivity = beginActivity(
      status,
      "Deleting project files and backups…",
    );
    try {
      for (let step = 0; step < 1000; step++) {
        const result = await ctx.client.request("/" + project.id + "/delete", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            operationId,
            expectedRevision,
            name: project.name,
          }),
        });
        if (result.deleted === true) {
          dialog.close();
          await ctx.navigate();
          ctx.notify("Project permanently deleted.");
          return;
        }
        if (result.deleting !== true)
          throw Error(
            "The deletion response was not recognized. Retry to check its progress.",
          );
      }
      throw Error(
        "Deletion has more work to do. Retry to continue the same deletion.",
      );
    } catch (problem) {
      status.textContent = "";
      error.append(document.createTextNode(problem.message));
      submit.textContent = "Retry deletion";
      cancel.textContent = "Close";
      if (problem.status === 409)
        error.append(
          button("Return to Projects", () => {
            dialog.close();
            void ctx.navigate();
          }),
        );
      if (problem.status === 401 && ctx.signIn)
        error.append(button("Log in again", () => ctx.signIn()));
    } finally {
      finishActivity();
      busy = false;
      submit.disabled = false;
      cancel.disabled = false;
    }
  };
  dialog.oncancel = (event) => {
    if (busy) event.preventDefault();
  };
  const footer = form.lastElementChild,
    content = node("div");
  content.append(...form.childNodes);
  content.removeChild(footer);
  window.BSConfirmation.frame(dialog, {
    title: "Delete project permanently",
    content,
    actions: footer,
    form,
  });
  dialog.setAttribute("aria-label", "Delete project permanently");
  if (!dialog.open) dialog.showModal();
  cancel.focus();
}
export function projectDeletionSection(ctx, project) {
  const section = window.BSUI.section({
    title: "Delete project",
    role: "delete-project",
    tooltip:
      "Permanently remove this project's website data and project backups. Whole-site copies can retain earlier data.",
  });
  section.body.append(
    node(
      "p",
      "Archive this project above to keep all parts. Permanent deletion also removes its unshared originals, files and project backups. Whole-site and downloaded copies may retain earlier data. A typed-name confirmation is required.",
    ),
    button("Delete project", () => showProjectDeletion(ctx, project), {
      variant: "danger",
    }),
  );
  return section.root;
}
