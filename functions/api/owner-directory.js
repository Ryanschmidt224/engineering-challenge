import { statement } from "./project-state.js";
import { readDirectory } from "./team-directory.js";
import { projectNameKey } from "../../assets/project-identity.js";

const key = (p, i, op = "") => [p, i, op].join("/");

// Both change requests and manufacturing reviews follow current responsibility.
// Assignment on a work order never transfers authority over the setup.
export function routingQueries(db, ownerId) {
  return [
    statement(
      db,
      "SELECT version FROM company_workspaces WHERE administrator_id=?",
      ownerId,
    ),
    statement(
      db,
      `SELECT r.source_key AS ref,json_extract(a.payload,'$.to.id') AS person
      FROM company_workspaces w JOIN company_activity a ON a.workspace_id=w.id AND a.sequence<=w.version
      JOIN json_each(a.payload,'$.targets') t JOIN company_records r ON r.workspace_id=w.id AND r.record_id=json_extract(t.value,'$.id')
      WHERE w.administrator_id=? AND json_extract(a.payload,'$.action')='transfer' ORDER BY a.sequence`,
      ownerId,
    ),
  ];
}

export function ownerDirectory(ownerId, team, workspaces, transfers) {
  const version = workspaces[0]?.version || 0;
  const people = team.people.map(
    ({ id, name, archived, departments, position }) => ({
      id,
      name,
      archived: !!archived,
      departments: departments || [],
      position: position || "",
    }),
  );
  const active = new Set(people.filter((p) => !p.archived).map((p) => p.id));
  const personId = active.has(team.ownerPersonId) ? team.ownerPersonId : null;
  const byName = new Map();
  for (const p of team.people)
    if (active.has(p.id))
      for (const name of [p.name, ...(p.aliases || [])]) {
        const normalized = projectNameKey(name);
        byName.set(
          normalized,
          byName.has(normalized) && byName.get(normalized) !== p.id
            ? null
            : p.id,
        );
      }
  const owners = new Map();
  for (const { ref, person } of transfers) {
    const [type, p, i, o] = JSON.parse(ref);
    if (type === "part" || type === "operation")
      owners.set(key(p, i, o), active.has(person) ? person : null);
  }
  const routingVersion = version + "/" + team.revision;
  const assigned = (p, i, op) => owners.get(key(p, i, op)) || null;
  const partOwner = (p, i) => assigned(p, i) || personId;
  const names = new Map(people.map((p) => [p.id, p.name]));
  return {
    active,
    byName,
    assigned,
    partOwner,
    people,
    personId,
    routingVersion,
    reviewer(p, i, op) {
      const ownerId = assigned(p, i, op) || partOwner(p, i);
      return { ownerId, owner: names.get(ownerId) || "Administrator" };
    },
    guard(w) {
      w.require(
        "coalesce((SELECT version FROM company_workspaces WHERE administrator_id=?),0)=?",
        ownerId,
        version,
      );
    },
  };
}

export async function reviewDirectory(env, ownerId) {
  const db = env.WORKSHOP_DB;
  const [team, [workspaces, transfers]] = await Promise.all([
    readDirectory(env, ownerId),
    db.batch(routingQueries(db, ownerId)),
  ]);
  return ownerDirectory(ownerId, team, workspaces.results, transfers.results);
}
