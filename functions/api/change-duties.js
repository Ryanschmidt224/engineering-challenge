// Active reviews, operation flags and concern reviewers follow the current
// part/operation owner. Explicit assignments live in the immutable change
// stream, so they need a new head, never an edit to the original evidence.
import { currentHeads, headJoin } from "./change-index.js";
import { statement } from "./project-state.js";
import { projectEngineSchemaReady } from "./project-engine-migrations.js";

const versions = `SELECT json_group_object(id,revision) AS token FROM (
 SELECT p.id,p.revision FROM engine_projects p WHERE p.owner_id=? AND p.restore_job_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id) ORDER BY p.id)`;

function handoff(record, from, to) {
  const transfer = from.id !== to.id;
  let count = 0,
    changed = false;
  const questionIds = [];
  function assign(row) {
    if (row.personId !== from.id) return false;
    count++;
    if (transfer) {
      row.originalPersonId ??= from.id;
      row.originalPersonName ??= row.personName;
    }
    row.personId = to.id;
    row.personName = to.name;
    changed = true;
    return true;
  }
  if (record.state !== "released" && record.requesterId === from.id) {
    count++;
    if (transfer) {
      record.originalRequesterId ??= from.id;
      record.requesterId = to.id;
      changed = true;
    }
  }
  if (record.kind === "inquiry") {
    for (const q of record.questions) {
      if (q.state === "answered") continue;
      const assigned = assign(q);
      if (assigned && transfer) questionIds.push(q.id);
      if (q.nextId === from.id) {
        if (!assigned) count++;
        if (transfer) {
          q.nextId = to.id;
          changed = true;
        }
      }
    }
    // Two slots can be routed to one replacement. Keep their separate
    // question IDs, messages and original recipients in the opening entry.
    if (questionIds.length)
      record.recipients = [...new Set(record.questions.map((q) => q.personId))];
  } else {
    for (const task of record.actions)
      if (
        !task.done &&
        (record.state !== "released" || task.due === "manufacture")
      )
        assign(task);
    if (
      record.state !== "released" &&
      record.selectedRecipients?.includes(from.id)
    ) {
      count++;
      if (transfer) {
        record.selectedRecipients = [
          ...new Set(
            record.selectedRecipients.map((id) =>
              id === from.id ? to.id : id,
            ),
          ),
        ];
        changed = true;
      }
    }
    if (transfer && changed && record.state !== "released")
      record.recipients = [
        ...new Set(
          record.recipients.map((id) => (id === from.id ? to.id : id)),
        ),
      ];
  }
  return { count, changed, questionIds };
}

export async function changeDuties(db, ownerId, from, to, directory) {
  const plan = { count: 0, writes: [], guards: [] };
  if (!(await projectEngineSchemaReady(db))) return plan;
  const [baseline, heads] = await db.batch([
    statement(db, versions, ownerId),
    statement(
      db,
      `WITH heads AS (${currentHeads("p.owner_id=?")})
    SELECT h.project_id,h.item_id,e.payload ${headJoin}
    JOIN engine_company_parts c ON c.storage_id=h.project_id AND c.item_id=h.item_id
    WHERE json_extract(e.payload,'$.record.state') IN ('open','requested','details','accepted','released')
      AND instr(e.payload,?)>0`,
      ownerId,
      from.id,
    ),
  ]);
  plan.guards.push({
    sql: "(" + versions + ")=?",
    values: [ownerId, baseline.results[0].token],
  });
  const at = new Date().toISOString(),
    projects = new Set();
  const admin = directory?.people.find((p) => p.id === directory.ownerPersonId);
  for (const row of heads.results) {
    const data = JSON.parse(row.payload),
      { record } = data;
    const { count, changed, questionIds } = handoff(record, from, to || from);
    plan.count += count;
    if (!to || !changed) continue;
    const transfer = from.id !== to.id;
    const action = transfer ? "transfer" : "rename";
    const entry = {
      action,
      at,
      actorId: ownerId,
      participantId: admin?.id || ownerId,
      participantName: admin?.name || "Administrator",
      recordedById: admin?.id || ownerId,
      recordedByName: admin?.name || "Administrator",
      fromId: from.id,
      toId: to.id,
      ...(questionIds.length && { questionIds }),
      note: transfer
        ? "Duties transferred from " + from.name + " to " + to.name + "."
        : from.name + " renamed to " + to.name + ".",
    };
    record.history.push(entry);
    record.updatedAt = at;
    Object.assign(data, {
      sequence: data.sequence + 1,
      action,
      actorId: ownerId,
      participantId: entry.participantId,
      participantName: entry.participantName,
      recordedBy: entry.participantName,
    });
    const eventId = crypto.randomUUID();
    projects.add(row.project_id);
    plan.writes.push(
      statement(
        db,
        `INSERT INTO engine_events
      (id,project_id,item_id,type,title,summary,payload,created_at)
      VALUES(?,?,?,'part_change',?,?,?,?)`,
        eventId,
        row.project_id,
        row.item_id,
        transfer ? "Change duties transferred" : "Assigned person renamed",
        entry.note,
        JSON.stringify(data),
        at,
      ),
    );
    const files = [
      ...new Set([
        ...record.fileIds,
        ...record.questions.flatMap((q) => q.fileIds),
      ]),
    ];
    if (files.length)
      plan.writes.push(
        statement(
          db,
          `INSERT INTO engine_file_links
      (id,project_id,file_id,event_id,role,active)
      SELECT json_extract(value,'$[0]'),?,json_extract(value,'$[1]'),?,'support',1
      FROM json_each(?)`,
          row.project_id,
          eventId,
          JSON.stringify(files.map((id) => [crypto.randomUUID(), id])),
        ),
      );
  }
  if (projects.size)
    plan.writes.push(
      statement(
        db,
        `UPDATE engine_projects AS p SET revision=json_extract(edit.value,'$[1]')
     FROM json_each(?) edit WHERE p.owner_id=? AND p.id=json_extract(edit.value,'$[0]')`,
        JSON.stringify([...projects].map((id) => [id, crypto.randomUUID()])),
        ownerId,
      ),
    );
  return plan;
}
