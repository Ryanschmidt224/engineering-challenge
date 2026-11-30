import { editable } from "./project-editors.js";
import { node } from "./workshop-ui.js";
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
      const editor = editable(
        editorContext,
        "Permanently delete " +
          (placement ? "placement" : entry ? "entry" : "step"),
        label,
        () => ({ title }),
        (data, revision) =>
          ctx.client.write(
            ctx.projectId,
            path + "/delete",
            "POST",
            data,
            revision,
          ),
        {
          confirmation: true,
          danger: true,
          check: async () => {
            const result = await ctx.client.request(
              "/" + ctx.projectId + path + "/delete-preview",
            );
            const current =
              result.revision === ctx.client.state.project.revision;
            return {
              allowed: result.allowed && current,
              reason: current
                ? result.reason
                : "The project changed. Reload before deleting.",
            };
          },
        },
      );
      editor.fields.append(
        node(
          "p",
          'Permanently delete "' +
            title +
            '"? ' +
            (placement
              ? "Only the selected placement is removed. Other placements remain; unused part data is erased only after the last placement is removed. "
              : "") +
            (instruction
              ? "This also permanently deletes its nested entries and attached photos/files. Deletion is blocked if anything outside this instruction uses them. "
              : "") +
            "This cannot be undone. Older backups may retain earlier copies.",
        ),
      );
    },
    { variant: "quiet", small: true },
  );
  control.dataset.pageEdit = "";
  return control;
}
