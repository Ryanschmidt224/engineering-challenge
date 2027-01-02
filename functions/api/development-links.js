import { listsKey, readLists } from "./part-migration-store.js";
import { validOrganization } from "./part-organization.js";
import { resolveCollectionOwners } from "./collection-owners.js";
import { guard } from "./development-history.js";
import { sha256 } from "./project-command.js";

const changed =
  "Collection membership changed. Reload and review the affected people again.";
export async function linkedCollections(db, bucket, actor, w, restore = false) {
  const account = actor.ownerId,
    key = listsKey(account);
  const obj = await bucket.get(key);
  const { data, revision, pending } = await readLists(obj, db, account);
  guard(
    !pending && validOrganization(data),
    "Reload Collections before proceeding.",
    409,
  );
  resolveCollectionOwners(data, actor.directory);
  const before = structuredClone(data);
  const prefix = "development:" + w.id + "/";
  const links = [];
  for (const group of data.collections) {
    if (restore) {
      const prior = w.links.find((g) => g.id === group.id);
      if (prior) {
        for (const [position, id] of prior.rows)
          if (!group.partIds.includes(id))
            group.partIds.splice(position, 0, id);
        links.push(prior);
      }
      continue;
    }
    const rows = [];
    group.partIds = group.partIds.filter((id, i) => {
      if (!id.startsWith(prefix)) return true;
      rows.push([i, id]);
      return false;
    });
    if (rows.length)
      links.push({
        id: group.id,
        name: group.name,
        owner: group.ownerId || actor.directory.ownerPersonId || "",
        rows,
      });
  }
  guard(
    validOrganization(data) && JSON.stringify(data).length < 2000000,
    "There is no room to restore these links.",
    409,
  );
  const people = [];
  // A collection may be on several profiles. Group by signed-in People ID
  // so one owner with several matching collections receives a single task.
  if (!restore && links.length) {
    const active = actor.directory.people.filter((p) => !p.archived);
    const root = "directory-layouts/" + account + "/";
    const profiles = new Map();
    for (const person of active) {
      const file =
        person.id === actor.directory.ownerPersonId
          ? "my-parts.json"
          : "my-parts/" + person.id + ".json";
      profiles.set(root + file, person.id);
    }
    const pins = new Map();
    let cursor;
    do {
      const list = await bucket.list({ prefix: root + "my-parts", cursor });
      for (const file of list.objects) {
        const id = profiles.get(file.key);
        if (!id) continue;
        const record = await bucket.get(file.key);
        if (record) pins.set(id, (await record.json()).collections);
      }
      cursor = list.truncated ? list.cursor : null;
    } while (cursor);
    for (const person of active) {
      const selected = links.filter(
        (g) => g.owner === person.id || pins.get(person.id)?.includes(g.id),
      );
      if (selected.length)
        people.push({
          id: person.id,
          name: person.name,
          groups: selected.map((g) => g.id),
        });
    }
  }
  const signature = await sha256(JSON.stringify([links, people]));
  async function stage(state, version) {
    if (!revision || (!links.length && !data.collections.length)) return;
    const token = crypto.randomUUID();
    const put = (body, etag) =>
      bucket.put(key, JSON.stringify(body), {
        onlyIf: { etagMatches: etag },
        httpMetadata: { contentType: "application/json" },
      });
    const staged = await put(
      {
        stage: "development-v1",
        token,
        version,
        before,
        after: data,
        until: Date.now() + 60000,
      },
      revision,
    );
    guard(staged, changed, 409);
    state.linkToken = token;
    // The D1 token determines the visible side even when the final R2
    // compaction fails. A later edit can replace the staged object directly.
    return () => put(data, staged.etag).catch(() => null);
  }
  return { links, people, signature, stage };
}
