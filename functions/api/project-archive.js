import { commitProjectCommand } from "./project-command.js";
import {
  ProjectNotFound,
  statement,
  unchangedProject,
} from "./project-state.js";

const outsideLibrary =
  "NOT EXISTS(SELECT 1 FROM engine_library_spaces WHERE project_id=?)";

export async function archiveProject(db, input, project, { archived }) {
  if (typeof archived !== "boolean")
    throw Error("Choose whether to archive or restore the project.");
  if (
    !(await statement(
      db,
      `SELECT 1 WHERE ${outsideLibrary}`,
      project.id,
    ).first())
  )
    throw new ProjectNotFound();
  if (Boolean(project.archived_at) === archived)
    return unchangedProject(db, project, input);
  return commitProjectCommand(db, input, (w) => {
    w.require(outsideLibrary, project.id);
    w.setProjectArchived(archived);
    return { projectId: project.id, archived };
  });
}
