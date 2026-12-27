import { listsKey, readLists } from "./part-migration-store.js";
import { TeamError } from "./team-directory.js";

// People transfers commit in the team directory. Resolve the committed
// handoff on read, so a failed directory write cannot change any collection.
// A change of My name transfers work without archiving anyone. Only follow
// handoffs newer than the assignment, so a deliberate reassignment sticks.
export function resolveCollectionOwners(data, directory) {
  const people = new Map(directory.people.map((p) => [p.id, p]));
  let changed = false;
  for (const group of data.collections) {
    if (!group.ownerId) continue;
    let person = people.get(group.ownerId);
    let after = group.ownerHandoffAt || "";
    const seen = new Set();
    while (
      person?.transferredTo &&
      !seen.has(person.id) &&
      (person.archived || person.transferredAt > after)
    ) {
      after = person.transferredAt || after;
      seen.add(person.id);
      person = people.get(person.transferredTo);
    }
    if (person && !person.archived && person.id !== group.ownerId) {
      group.ownerId = person.id;
      if (person.transferredAt) group.ownerHandoffAt = person.transferredAt;
      else delete group.ownerHandoffAt;
      changed = true;
    }
  }
  return changed;
}

export async function checkCollectionTransfer(
  env,
  prior,
  { action, id, transferTo },
) {
  if (
    action !== "archive" &&
    action !== "restore" &&
    !(action === "setOwner" && transferTo)
  )
    return;
  const key = listsKey(prior.ownerId);
  const object = await env.PHOTOS.get(key);
  if (!object) return;
  const { data, pending } = await readLists(
    object,
    env.WORKSHOP_DB,
    prior.ownerId,
  );
  const changed = resolveCollectionOwners(data, prior);
  if (action === "archive" && !transferTo) {
    if (data.collections.some((c) => c.ownerId === id))
      throw new TeamError(
        409,
        "Choose a person to take over this person's collections or clear their collection assignments first.",
      );
    return;
  }
  // Persist the previous committed handoff before a restore or a second
  // transfer can replace its history, even if nobody visited Parts between.
  if (!changed) return;
  if (
    pending ||
    !(await env.PHOTOS.put(key, JSON.stringify(data), {
      onlyIf: { etagMatches: object.etag },
      httpMetadata: { contentType: "application/json" },
    }))
  )
    throw new TeamError(
      409,
      "The collection list changed. Reopen Parts and retry the change in People.",
    );
}
