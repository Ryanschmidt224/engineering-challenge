import { loadOrganization, saveOrganization } from "./part-organization.js";
import { loadPersonalLists, savePersonalLists } from "./personal-lists.js";
import { read, save } from "./prototype-queue.js";
import { requestWorkshop } from "./workshop-ui.js";
import { newCollection } from "./collection-wizard.js";
import { createCadFiles } from "./solidworks.js";

export async function openCollection(development = false) {
  const [organization, personal, data] = await Promise.all([
    loadOrganization(),
    loadPersonalLists().catch(() => null),
    read().catch((e) => {
      if (development) throw e;
      return null;
    }),
  ]);
  if (
    (personal && personal.account !== organization.account) ||
    (data && data.owner !== organization.account)
  )
    throw Error("Your sign-in changed. Reload Parts.");
  if (development && !data?.edit)
    throw Error("Engineering access is required to create a development.");
  const codes = new Set(
    [...organization.collections, ...(data?.spaces || [])]
      .map((c) => c.number?.toUpperCase())
      .filter(Boolean),
  );
  let i = 1;
  while (codes.has("C" + String(i).padStart(4, "0"))) i++;
  const check = (number) => {
    if (number && codes.has(number))
      throw Error("That collection number is already in use.");
  };
  // Personal shortcuts have their own revision. Never resubmit an already
  // created collection if only the shortcut failed.
  async function pin(key) {
    try {
      if (!personal) throw Error("Your list profile could not be loaded.");
      await savePersonalLists({
        ...personal,
        collections: [key, ...personal.collections.filter((x) => x !== key)],
      });
    } catch (e) {
      window.alert(
        "Collection saved. Pin it later from the picker. " + e.message,
      );
    }
  }
  newCollection({
    development,
    data,
    owners: data?.team ? data.people : [],
    code: "C" + String(i).padStart(4, "0"),
    library: async () =>
      (await requestWorkshop("/api/project-engine/library")).items.filter(
        (p) => p.partId && !p.archived,
      ),
    async standard({ name, number, ownerId, partIds, pin: requested }) {
      check(number);
      if (
        organization.collections.some(
          (c) => c.name.trim().toLowerCase() === name.toLowerCase(),
        )
      )
        throw Error("That collection name is already in use.");
      const id = crypto.randomUUID();
      const group = {
        id,
        name,
        description: "",
        partIds,
        ...(number && { number }),
        ...(ownerId && { ownerId }),
      };
      await saveOrganization({
        ...organization,
        collections: [...organization.collections, group],
      });
      if (requested) await pin(id);
      location.assign("/items.html?view=collections&category=" + id);
    },
    change: (cmd) => {
      check(cmd.number);
      return save(data, null, cmd);
    },
    onCad: async (saved, items) => {
      try {
        await createCadFiles(saved, items);
      } catch (e) {
        window.alert(
          "Your reservations were saved. Retry from SOLIDWORKS preview. " +
            e.message,
        );
      }
    },
    onPin: (id) => pin("dev-" + id),
    onDone: (space) =>
      location.assign(
        "/items.html?view=development&design=" + encodeURIComponent(space.id),
      ),
  });
}
