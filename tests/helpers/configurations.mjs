import { fixture } from "./sales.mjs";
import { listsKey } from "../../functions/api/part-migration-store.js";

// Use the normal owner API for real part identities and stock. The synthetic
// collections only reference those IDs, just like the Parts directory.
export async function configurationFixture(t) {
  const f = await fixture(t);
  const stockIds = [],
    ids = [];
  for (const [name, sku, initialQuantity] of [
    ["Standard machine", "M101", 2],
    ["Large machine", "M102", 1],
    ["Sensor", "S101", 4],
  ]) {
    const { projectId, itemId } = await f.call("/api/project-engine/library", {
      expectedRevision: null,
      details: { name, fields: { supply: "purchased" } },
    });
    const { partId } = await f.call(
      "/api/project-engine/projects/" +
        projectId +
        "/items/" +
        itemId +
        "/changes",
    );
    ids.push(partId);
    await f.api();
    const result = await f.write({
      action: "saveItem",
      item: {
        name,
        sku,
        unit: "pcs",
        initialQuantity,
        leadDays: 5,
        projectId,
        itemId,
        partId,
      },
    });
    stockIds.push(result.itemId);
  }
  const collections = [
    {
      id: "machines",
      name: "Machines",
      partIds: ids.slice(0, 2),
      description: "",
    },
    { id: "extras", name: "Extras", partIds: [ids[2]], description: "" },
  ];
  await f.env.PHOTOS.put(
    listsKey(f.ownerId),
    JSON.stringify({ collections, pinned: [], commonStock: [] }),
  );
  const setup = {
    number: "C0342",
    name: "Inspection system",
    kind: "Assembly",
    baseCents: 1200000,
    batch: 2,
    days: { standard: 2, p1: 1, p2: 2, filler: 4 },
    groups: [
      {
        name: "Machine",
        collectionId: "machines",
        mode: "one",
        options: [
          { stockId: stockIds[0], quantity: 1, deltaCents: 0 },
          { stockId: stockIds[1], quantity: 1, deltaCents: 400000 },
        ],
      },
      {
        name: "Extras",
        collectionId: "extras",
        mode: "optional",
        options: [{ stockId: stockIds[2], quantity: 2, deltaCents: 35000 }],
      },
    ],
    blocked: [[stockIds[1], stockIds[2]]],
    presets: [],
  };
  const {
    configurations: [configuration],
  } = await f.write({ action: "saveConfiguration", configuration: setup });
  const { id, revision } = configuration;
  const configured = (
    selection = [stockIds[0], stockIds[2]],
    quantity = 1,
  ) => ({
    kind: "configured",
    quantity,
    configuration: { id, revision, selection },
  });
  return { ...f, configuration, stockIds, configured, collections };
}
