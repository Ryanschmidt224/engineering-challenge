import { editable } from "./project-editors.js";
import { node } from "./workshop-ui.js";
function placementWarning(
  title,
  { eraseDefinition, historyCount, partNumber },
) {
  const name = partNumber ? partNumber + " - " + title : title;
  if (!eraseDefinition)
    return `Delete this placement of "${name}"? Other placements remain, along with the part and its history. This cannot be undone.`;
  const history =
    historyCount === 1 ? "1 history entry" : historyCount + " history entries";
  return (
    `Permanently delete "${name}"? This is its last placement. ` +
    "This removes the part, its assembly instructions, build log, manufacturing details and attachments. " +
    (historyCount
      ? `It also deletes ${history}, including any saved revisions. `
      : "") +
    "Shared files and any Workshop original are kept. This cannot be undone. Older backups may retain copies."
  );
}
export function unusedProjectDeleteControl(
  ctx,
  { path, title, label, placement = false, entry = false, instruction = false },
) {
  const editorContext = placement
    ? {
        ...ctx,
        refresh: async () => {
          await ctx.navigate(ctx.projectId);
          return true;
        },
      }
    : ctx;
  const control = window.BSUI.button(
    label,
    () => {
      const message = node("p");
      let checkedRevision;
      const editor = editable(
        editorContext,
        "Permanently delete " +
          (placement ? "placement" : entry ? "entry" : "step"),
        label,
        () => ({ title }),
        (data, revision) => {
          if (placement && revision !== checkedRevision)
            throw Error(
              "The project changed. Close this window and check the part again.",
            );
          return ctx.client.write(
            ctx.projectId,
            path + "/delete",
            "POST",
            data,
            revision,
          );
        },
        {
          confirmation: true,
          danger: true,
          check: async () => {
            const result = await ctx.client.request(
              "/" + ctx.projectId + path + "/delete-preview",
            );
            const current =
              result.revision === ctx.client.state.project.revision;
            if (placement && current && result.allowed) {
              checkedRevision = result.revision;
              message.textContent = placementWarning(title, result);
            }
            return {
              allowed: result.allowed && current,
              reason: current
                ? result.reason
                : "The project changed. Reload before deleting.",
            };
          },
        },
      );
      if (!placement)
        message.textContent =
          'Permanently delete "' +
          title +
          '"? ' +
          (instruction
            ? "This also permanently deletes its nested entries and attached photos/files. Deletion is blocked if anything outside this instruction uses them. "
            : "") +
          "This cannot be undone. Older backups may retain earlier copies.";
      editor.fields.append(message);
    },
    { variant: "quiet", small: true },
  );
  control.dataset.pageEdit = "";
  return control;
}
