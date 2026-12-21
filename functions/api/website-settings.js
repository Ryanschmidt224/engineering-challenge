import { projectNameKey } from "../../assets/project-identity.js";
import { readDirectory } from "./team-directory.js";
import {
  normalizeWebsiteSettings,
  independentSettingKeys,
} from "../../assets/website-settings-model.js";
export async function readWebsiteSettings(db) {
  const row = await db
    .prepare("SELECT revision,value FROM website_settings WHERE id='global'")
    .first();
  if (!row) throw Error("Website settings are unavailable.");
  return {
    revision: row.revision,
    ...normalizeWebsiteSettings(JSON.parse(row.value)),
  };
}
// Old snapshots label the owner by name. Match reserved aliases to the same
// person while projecting only current, assignable names and stable IDs.
function choicesFor(settings, team) {
  const active = team.people.filter((p) => !p.archived && p.name.length <= 80);
  const find = (name) =>
    typeof name === "string" &&
    active.find((p) =>
      [p.name, ...(p.aliases || [])].some(
        (previous) => projectNameKey(previous) === projectNameKey(name),
      ),
    );
  const selected =
    find(settings.defaultOwner) ??
    active.find((p) => p.id === team.ownerPersonId) ??
    active[0];
  return {
    names: active.map((p) => p.name),
    people: active.map(({ id, name }) => ({ id, name })),
    selected,
    find,
  };
}

export async function configuredOwner(
  db,
  env,
  ownerId,
  data = {},
  current = null,
) {
  const settings = await readWebsiteSettings(db);
  const { owner_name: value, ownerPersonId: personId } = data;
  // Internal standalone-space creation can run in a D1-only context.
  let name = settings.defaultOwner;
  if (env) {
    const choices = choicesFor(settings, await readDirectory(env, ownerId));
    if (!choices.selected && current === null)
      throw Object.assign(
        Error(
          "Add an active person with a name up to 80 characters in Website settings.",
        ),
        { status: 409 },
      );
    let person = choices.selected;
    if (value !== undefined) person = choices.find(value);
    else if (personId !== undefined)
      person = choices.people.find((p) => p.id === personId);
    else if (current !== null) person = choices.find(current);
    if (person && (personId === undefined || person.id === personId))
      name = person.name;
    // Keep unmatched legacy labels while editing unrelated project fields.
    else if (
      personId === undefined &&
      current !== null &&
      (value === undefined || current === value)
    )
      name = current;
    else
      throw Error(
        "Choose an active project owner from People in Website settings.",
      );
  }
  return {
    name,
    guard(writer) {
      // A concurrent rename/transfer updates the settings snapshot. Never
      // recreate its former label between the directory read and D1 commit.
      writer.require(
        "(SELECT revision FROM website_settings WHERE id='global')=?",
        settings.revision,
      );
    },
  };
}
export async function websiteSettingsBody(request) {
  const raw = await request.text();
  if (raw.length > 200000)
    throw Object.assign(Error("Settings too large"), { status: 413 });
  const body = JSON.parse(raw);
  if (
    typeof body.expectedRevision !== "string" ||
    body.expectedRevision.length > 80
  )
    throw Error("Load website settings before saving.");
  const value = normalizeWebsiteSettings(body.value);
  // An older, still-open settings page submits only owners and tags.
  for (const key of independentSettingKeys)
    if (!Object.hasOwn(body.value, key)) delete value[key];
  return {
    expectedRevision: body.expectedRevision,
    value,
    defaultOwnerId: body.value.defaultOwnerId,
  };
}
export async function websiteSettingsResponse(db, body, env, ownerId) {
  const current = await readWebsiteSettings(db);
  const choices = env && choicesFor(current, await readDirectory(env, ownerId));
  const present = (settings) =>
    choices
      ? {
          ...settings,
          ownerPeople: choices.people,
          defaultOwnerId: choices.find(settings.defaultOwner)?.id ?? null,
        }
      : settings;
  // A legacy directory can have no project-compatible names. Keep the valid
  // settings snapshot readable for repairs without granting it new assignments.
  if (choices?.selected) {
    current.owners = choices.names;
    current.defaultOwner = choices.selected.name;
  }
  if (!body) return present(current);
  if (choices) {
    if (JSON.stringify(body.value.owners) !== JSON.stringify(current.owners))
      throw Object.assign(
        Error(
          "Project owners come from People. Reload Website settings and review the available names.",
        ),
        { status: 409 },
      );
    const selected = choices.selected
      ? choices.people.find((p) => p.name === body.value.defaultOwner)
      : body.value.defaultOwner === current.defaultOwner && { id: null };
    if (
      !selected ||
      (body.defaultOwnerId !== undefined && body.defaultOwnerId !== selected.id)
    )
      throw Object.assign(
        Error(
          "The default owner changed. Choose an active person and try again.",
        ),
        { status: 409 },
      );
  }
  const { revision: priorRevision, ...original } = current;
  const value = normalizeWebsiteSettings({
    ...original,
    ...body.value,
    backupReminder: current.backupReminder,
  });
  if (JSON.stringify(value) === JSON.stringify(original))
    return present(current);
  const conflict = () =>
    Object.assign(
      Error("Website settings changed. Reload and review before saving."),
      { status: 409 },
    );
  if (body.expectedRevision !== priorRevision) throw conflict();
  const revision = crypto.randomUUID(),
    result = await db
      .prepare(
        "UPDATE website_settings SET value=?,revision=? WHERE id='global' AND revision=?",
      )
      .bind(JSON.stringify(value), revision, current.revision)
      .run();
  if (result.meta.changes !== 1) throw conflict();
  return present({ revision, ...value });
}
