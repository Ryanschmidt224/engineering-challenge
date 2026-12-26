import { projectLabel } from "./project-identity.js";
import { node } from "./workshop-ui.js";

export function projectArchiveSection(ctx, project, editor, clean, onSaved) {
  const archived = !!project.archived_at;
  const label = archived ? "Restore project" : "Archive project";
  const revision = project.revision;
  const section = window.BSUI.section({
    title: "Project visibility",
    role: "archive-project",
    open: true,
  });
  const status = node("p", "", "error");
  status.setAttribute("role", "alert");
  const action = window.BSUI.button(label, change);
  section.body.append(
    node(
      "p",
      archived
        ? "Archived. Restore this project to edit its settings and placements."
        : "Hide this project from active lists. You can restore it from Archived workspaces.",
      "muted",
    ),
    action,
    status,
  );

  function checkSettings() {
    if (!clean() || editor.form.hasAttribute("aria-busy"))
      throw Error("Save or cancel your settings changes first.");
    if (
      !action.isConnected ||
      ctx.client.state.project.id !== project.id ||
      ctx.client.state.project.revision !== revision ||
      editor.revision !== revision
    )
      throw Error("Reload the project to see its latest settings.");
  }

  async function change() {
    status.textContent = "";
    try {
      checkSettings();
      const name = projectLabel(project);
      const confirmed = await window.BSConfirmation.open({
        title: label + "?",
        message: archived
          ? `Return ${name} to active lists? Its settings and placements become editable again. Tests keep their own status.`
          : `Archive ${name}? Only this project leaves active lists. Settings and placements become read-only until you restore it. Parts, files, history, stock and work in progress stay available. Tests keep their own status.`,
        confirmLabel: label,
      });
      if (!confirmed) return;
      checkSettings();
      action.disabled = true;
      editor.form.inert = true;
      await ctx.client.write(
        project.id,
        "/archive",
        "POST",
        { archived: !archived },
        revision,
      );
      if (!action.isConnected) return;
      onSaved();
      if ((await ctx.refresh()) === false)
        throw Error(
          "Project visibility saved. Reload the project to see the change.",
        );
      ctx.client.acknowledge(project.id);
      ctx.notify(archived ? "Project restored." : "Project archived.");
    } catch (error) {
      status.textContent =
        error.status === 409
          ? "The project changed. Reload it before trying again."
          : error.message;
    } finally {
      editor.form.inert = false;
      action.disabled = false;
    }
  }
  return section.root;
}
