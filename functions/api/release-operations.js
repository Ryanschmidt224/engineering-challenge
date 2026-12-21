import { canonicalJSON, sha256 } from "./project-command.js";
import { operationHistory } from "./operation-instructions.js";
import { statement } from "./project-state.js";

// Assignment to do the work is distinct from responsibility for the process.
// Freeze the last explicit transfer with the operation. A later transfer must
// never rewrite the release or sign a review on the assignee's behalf.
async function ownership(db, project, item) {
  const [workspaces, changes] = await db.batch([
    statement(
      db,
      "SELECT version FROM company_workspaces WHERE administrator_id=?",
      project.owner_id,
    ),
    statement(
      db,
      `SELECT json_extract(r.source_key,'$[3]') AS id, json_extract(a.payload,'$.to') AS person
     FROM company_workspaces w JOIN company_records r ON r.workspace_id=w.id
     JOIN company_activity a ON a.workspace_id=w.id AND a.sequence<=w.version
     JOIN json_each(a.payload,'$.targets') t ON json_extract(t.value,'$.id')=r.record_id
     WHERE w.administrator_id=? AND json_extract(a.payload,'$.action')='transfer'
     AND json_extract(r.source_key,'$[0]')='operation' AND json_extract(r.source_key,'$[1]')=?
     AND json_extract(r.source_key,'$[2]')=? ORDER BY a.sequence`,
      project.owner_id,
      project.id,
      item.id,
    ),
  ]);
  const version = workspaces.results[0]?.version || 0;
  return {
    owners: new Map(
      changes.results.map((row) => [row.id, JSON.parse(row.person)]),
    ),
    guard(w) {
      w.require(
        "coalesce((SELECT version FROM company_workspaces WHERE administrator_id=?),0)=?",
        project.owner_id,
        version,
      );
    },
  };
}

const tooling = (row) => row.kind === "fixture" || row.kind === "tool";
async function version(content, last) {
  const digest = await sha256(canonicalJSON(content));
  return {
    digest,
    level: last?.digest === digest ? last.level : (last?.level || 0) + 1,
  };
}

// Version the setup text and the tooling list independently of the part.
// Compare saved content, excluding the operator, cost and review status.
export async function operationVersions(db, project, item, frozen) {
  const operations = frozen.manufacturing?.operations || [];
  if (!operations.length) return { versions: [], guard() {} };
  const { owners, guard } = await ownership(db, project, item);
  const prior = await operationHistory(db, project.id, item.id);
  const files = new Map(frozen.files.map((file) => [file.id, file.sha256]));
  const templates = new Map(frozen.templates.map((t) => [t.id, t]));
  const versions = [];
  for (const op of operations) {
    const before = prior.get(op.id);
    const groups = [op, ...(op.setups || [])];
    const tools = groups.flatMap((group, i) =>
      group.details.filter(tooling).map(({ kind, value }) => [i, kind, value]),
    );
    const instructions = groups.map((group) => ({
      title: group.title,
      details: group.details
        .filter((row) => !tooling(row))
        .map(({ kind, value, photoIds, title, checklistNote }) => [
          kind,
          kind === "instructions"
            ? templates.get(value)
            : kind === "photo"
              ? files.get(value)
              : value,
          (photoIds || []).map((id) => files.get(id)),
          // Preserve prior digests when optional setup metadata is absent.
          ...(title || checklistNote ? [title || "", checklistNote || ""] : []),
        ]),
    }));
    const documents = frozen.external
      .filter((row) => row.source.startsWith("document:" + op.id + ":"))
      .map((row) => files.get(row.fileId));
    const issued = await version(
      [op.source, instructions, op.specs || null, documents],
      before?.instructions,
    );
    // Carry shop instructions only while the issued setup still matches.
    // A late update on an older pin reserves its number on this operation.
    const unchanged = before?.instructions.digest === issued.digest;
    if (before && before.highest > before.instructions.level)
      issued.level = before.highest + 1;
    versions.push({
      id: op.id,
      owner: owners.get(op.id) || null,
      instructions: issued,
      ...(unchanged &&
        before.instructionText && {
          instructionText: before.instructionText,
          instructionId: before.instructionId,
        }),
      tooling:
        tools.length || before?.tooling
          ? await version(tools, before?.tooling)
          : null,
    });
  }
  return { versions, guard };
}
