import { expect } from "@playwright/test";

// Use real collection membership and company part IDs. Loose stock rows
// cannot exercise the boundary between proposed choices and tracked parts.
export async function setupConfiguration({ page, context, request, baseURL }) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  const load = async (path) => (await api.get(path)).json();
  async function write(path, data, method = "post") {
    const result = await api[method](path, {
      headers: { origin: new URL(baseURL).origin },
      data,
    });
    expect(result.ok(), await result.text()).toBe(true);
    return result.json();
  }
  const inventory = "/api/inventory",
    library = "/api/project-engine/library",
    organization = "/api/project-engine/part-organization";
  const read = () => load(inventory);
  const post = async (command) =>
    write(inventory, {
      ...command,
      operationId: crypto.randomUUID(),
      expectedRevision: (await read()).revision,
    });
  const rows = [
    ["A101", "Standard machine", 2, 1000000],
    ["A102", "Large machine", 1, 1400000],
    ["B101", "Standard computer", 4, 200000],
    ["B102", "Industrial computer", 0, 280000],
  ];
  for (const [sku, name] of rows)
    await write(library, {
      operationId: crypto.randomUUID(),
      expectedRevision: null,
      assignNumber: false,
      details: { name, part_number: sku, fields: { supply: "purchased" } },
    });
  const parts = (await load(library)).items;
  const items = [];
  for (const [sku, name, initialQuantity, sellCents] of rows) {
    const { partId, projectId, itemId } = parts.find((p) => p.name === name);
    const saved = await post({
      action: "saveItem",
      item: {
        sku,
        name,
        partId,
        projectId,
        itemId,
        unit: "pcs",
        initialQuantity,
        unitCents: Math.round(sellCents / 2),
        sellCents,
        leadDays: 7,
      },
    });
    items.push(saved.items.find((i) => i.id === saved.itemId));
  }
  const collections = ["Machines", "Computers"].map((name, i) => ({
    name,
    id: name.toLowerCase(),
    description: "",
    partIds: items.slice(i * 2, i * 2 + 2).map((item) => item.partId),
  }));
  await write(
    organization,
    { ...(await load(organization)), collections },
    "put",
  );
  const rule = {
    number: "C0342",
    name: "Inspection system",
    kind: "Assembly",
    baseCents: 1200000,
    batch: 2,
    days: { standard: 2, p1: 1, p2: 1, filler: 4 },
    presets: [],
    archived: false,
    groups: collections.map((c, i) => ({
      name: c.name.slice(0, -1),
      collectionId: c.id,
      mode: "one",
      options: items.slice(2 * i, 2 * i + 2).map((item, j) => ({
        stockId: item.id,
        quantity: 1,
        deltaCents: j ? (i ? 80000 : 400000) : 0,
      })),
    })),
    blocked: [[items[1].id, items[2].id]],
  };
  page.on("pageerror", (error) => {
    throw error;
  });
  return { read, post, rule, items };
}
