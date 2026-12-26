import { isPartsOwner } from "./part-migration-store.js";
import { partStoreSQL } from "./part-storage.js";
import { withProjectDetails } from "./project-overview.js";
import { normalizeOverview } from "../../assets/project-overview-model.js";
import {
  developmentTest,
  normalizeDevelopmentTest,
  testStatusLabel,
} from "../../assets/project-development-model.js";
import { projectNumber } from "../../assets/project-identity.js";
import {
  commitProjectCommand,
  replayProjectCommand,
} from "./project-command.js";
import { ownedProject, expectedProject, rows, uuid } from "./project-state.js";
import { availableQueue, changeAssignment } from "./task-routing.js";

const visible = `p.owner_id=? AND p.restore_job_id IS NULL AND NOT ${partStoreSQL()} AND NOT EXISTS(SELECT 1 FROM engine_project_deletions WHERE project_id=p.id)`;
const parent = "json_extract(p.overview,'$.developmentTest.parentId')";
const root = `EXISTS(SELECT 1 FROM engine_projects p WHERE p.id=? AND ${visible} AND ${parent} IS NULL)`;
const activePair =
  "NOT EXISTS(SELECT 1 FROM engine_project_archives WHERE project_id IN (?,?) AND archived_at IS NOT NULL)";
const noChildren = `NOT EXISTS(SELECT 1 FROM engine_projects p WHERE ${visible} AND ${parent}=?)`;
const selection = `SELECT p.id,p.name,p.owner_name,p.revision,n.project_number,p.overview FROM engine_projects p JOIN engine_project_numbers n ON n.project_id=p.id WHERE ${visible}`;

export async function developmentDirectory(db, ownerId, projectId) {
  return (
    await rows(
      db,
      selection +
        ` AND (p.id=? OR (${parent}=? AND NOT EXISTS(
        SELECT 1 FROM engine_project_archives a WHERE a.project_id=p.id AND a.archived_at IS NOT NULL
      ))) ORDER BY n.project_number`,
      ownerId,
      projectId,
      projectId,
    )
  ).map((row) => {
    const { overview, ...project } = row;
    return { ...project, test: developmentTest(row) };
  });
}

export async function developmentPlan(db, input, raw, value, projectDetails) {
  if (projectDetails !== undefined && !value)
    throw Error("Choose a test to save project details.");
  if (value === undefined) return { overview: raw, guard() {} };
  const saved = normalizeOverview(raw);
  const overview =
    projectDetails === undefined
      ? saved
      : await withProjectDetails(db, saved, projectDetails);
  if (value === null) {
    if (overview.developmentTest) overview.developmentTest.parentId = null;
    return { overview: JSON.stringify(overview), guard() {} };
  }
  const test = normalizeDevelopmentTest(value);
  if (test.parentId === null) {
    overview.developmentTest = test;
    return {
      overview: JSON.stringify(normalizeOverview(overview)),
      guard() {},
    };
  }
  if (test.parentId === input.projectId)
    throw Error("A test cannot contain itself.");
  // Keep existing tests actionable even if their parent later leaves the active list.
  const assigning = test.parentId !== overview.developmentTest?.parentId;
  const pair = assigning ? [test.parentId, input.projectId] : [];
  const valid = await db
    .prepare(
      `SELECT ${root} AS parent, ${noChildren} AS child, ${assigning ? activePair : "1"} AS active`,
    )
    .bind(test.parentId, input.actorId, input.actorId, input.projectId, ...pair)
    .first();
  if (!valid.parent || !valid.child)
    throw Error(
      "Choose a standalone parent project; move its existing tests out before converting a project.",
    );
  if (!valid.active)
    throw Error("Restore archived projects before adding a test.");
  overview.developmentTest = test;
  return {
    overview: JSON.stringify(normalizeOverview(overview)),
    guard(w) {
      w.require(root, test.parentId, input.actorId);
      w.require(noChildren, input.actorId, input.projectId);
      if (assigning) w.require(activePair, ...pair);
    },
  };
}

export async function developmentTasks(db, identity) {
  if (!db) return [];
  const projects = await rows(
    db,
    `SELECT p.id,p.name,p.revision,p.overview,parent.name AS parent_name,n.project_number
    FROM engine_projects p JOIN engine_projects parent ON parent.id=${parent} AND parent.owner_id=p.owner_id
    JOIN engine_project_numbers n ON n.project_id=parent.id
    WHERE ${visible} AND parent.restore_job_id IS NULL
    AND json_extract(parent.overview,'$.developmentTest.parentId') IS NULL
    AND NOT EXISTS(SELECT 1 FROM engine_project_deletions WHERE project_id=parent.id)
    AND NOT EXISTS(SELECT 1 FROM engine_library_spaces WHERE project_id=parent.id)`,
    identity.ownerId,
  );
  return projects.flatMap((project) => {
    const test = developmentTest(project);
    const person = identity.directory.people.find(
      (p) => p.id === test.assigneeId && !p.archived,
    );
    const complete = test.status === "complete";
    const queue = availableQueue(identity, test, !complete);
    const assigned = !!person && person.id === identity.personId;
    if (!identity.admin && !assigned && !queue) return [];
    return [
      {
        source: "development-test",
        projectId: project.id,
        opId: project.id,
        projectName: project.parent_name,
        projectNumber: projectNumber(project),
        partName: project.name,
        title: "Development test",
        department: test.department,
        assigneeId: person?.id || "",
        assignee: person?.name || "",
        revision: project.revision,
        bucket: complete ? "completed" : "ready",
        label: testStatusLabel(test.status),
        canClaim: queue,
        canAssign: identity.admin && !complete,
        action: !complete && (identity.admin || assigned) ? "complete" : "",
        actionLabel: "Complete",
        undoLabel: complete && identity.admin ? "Reopen" : "",
        notificationId: complete
          ? ""
          : [
              project.id,
              test.assigneeId,
              test.department,
              project.revision,
            ].join("/"),
      },
    ];
  });
}

export async function updateDevelopmentTask(db, identity, body) {
  const { projectId, operationId, expectedRevision, action } = body;
  if (
    ![projectId, operationId, expectedRevision].every(uuid) ||
    !["assign", "claim", "complete", "undo"].includes(action)
  )
    throw Object.assign(Error("Choose a development test and valid action."), {
      status: 400,
    });
  const input = {
    projectId,
    operationId,
    expectedRevision,
    actorId: identity.ownerId,
    payload: { type: "development-task", ...body, userId: identity.userId },
  };
  const replay = await replayProjectCommand(db, input);
  if (replay) return replay.result;
  if (await isPartsOwner(db, identity.ownerId))
    throw Object.assign(Error("This test is now a historical record."), {
      status: 409,
    });
  const project = await ownedProject(db, projectId, identity.ownerId);
  expectedProject(project, input);
  const test = developmentTest(project);
  if (!test) throw Object.assign(Error("Task unavailable."), { status: 404 });
  if (action === "assign" || action === "claim") {
    if (test.status === "complete")
      throw Object.assign(Error("Reopen the test first."), { status: 409 });
    changeAssignment(identity, test, body, true);
    delete test.assignee;
  } else if (
    action === "undo" &&
    identity.admin &&
    test.status === "complete"
  ) {
    test.status = "in-progress";
  } else if (
    action === "complete" &&
    test.status !== "complete" &&
    (identity.admin ||
      (test.assigneeId === identity.personId &&
        identity.directory.people.some(
          (p) => p.id === identity.personId && !p.archived,
        )))
  ) {
    test.status = "complete";
  } else throw Object.assign(Error("Task unavailable."), { status: 404 });
  const plan = await developmentPlan(db, input, project.overview, test);
  return commitProjectCommand(db, input, (w) => {
    w.require(
      "NOT EXISTS(SELECT 1 FROM engine_parts_owners WHERE owner_id=?)",
      identity.ownerId,
    );
    plan.guard(w);
    w.update(
      "engine_projects",
      { overview: plan.overview },
      { id: projectId, owner_id: identity.ownerId },
    );
    return { projectId };
  });
}
