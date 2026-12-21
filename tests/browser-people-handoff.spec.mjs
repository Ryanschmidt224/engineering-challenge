import { test, expect } from "@playwright/test";

test("one directory handoff keeps Parts, an open PO, purchasing setup and both ownership roles together", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const read = async (path) => (await context.request.get(path)).json();
  async function write(path, data, status = 200) {
    const response = await context.request.post(path, {
      headers: { origin: baseURL },
      data: { operationId: crypto.randomUUID(), ...data },
    });
    expect(response.status(), await response.text()).toBe(status);
    return response.json();
  }
  const engine = "/api/project-engine",
    team = "/api/team",
    inv = "/api/inventory",
    roles = engine + "/responsibilities";
  const update = async (path, data, status) =>
    write(
      path,
      { ...data, expectedRevision: (await read(path)).revision },
      status,
    );
  const directory = await update(team, {
    action: "add",
    kind: "vendors",
    name: "Spring supplier",
  });
  const buyer = directory.people.find((p) => p.name === "Wes"),
    next = directory.people.find((p) => p.name === "Wyatt");
  const part = await write(engine + "/library", {
    details: { name: "Plate", fields: { supply: "made" } },
    expectedRevision: null,
  });
  const { partId } = (await read(engine + "/library")).items.find(
    (r) => r.itemId === part.itemId,
  );
  const initial = await read(roles);
  const target = initial.records.find(
    (r) => r.kind === "part" && r.itemId === part.itemId,
  );
  await write(roles, {
    revision: initial.revision,
    action: "transfer",
    ids: [target.id],
    ownerId: buyer.id,
  });
  await update(inv, {
    action: "setManufacturingOwner",
    partId,
    personId: buyer.id,
  });
  const created = await update(inv, {
    action: "saveItem",
    item: {
      name: "Springs",
      unit: "pcs",
      initialQuantity: 2,
      minStock: 2,
      purchaseQty: 5,
      buyerId: buyer.id,
      vendorId: directory.addedId,
    },
  });
  expect(created.orders).toHaveLength(1);
  const verify = async (person) => {
    const stock = await read(inv);
    expect(stock.orders).toHaveLength(1);
    expect(stock.orders[0]).toMatchObject({
      id: created.orders[0].id,
      buyerId: person.id,
      buyer: person.name,
      status: "draft",
    });
    expect(stock.items[0]).toMatchObject({ buyerId: person.id, onHand: 2 });
    expect(stock.manufacturingOwners[0]).toMatchObject({
      partId,
      personId: person.id,
    });
    const ref = (await read(roles)).records.find((r) => r.id === target.id);
    expect(ref).toMatchObject({ ownerId: person.id, ownerName: person.name });
    await page.goto("/items.html");
    for (const field of ["Engineering", "Manufacturing"]) {
      const control = page.getByRole("combobox", {
        name: new RegExp("^" + field + " owner for "),
      });
      await expect(control).toHaveValue(person.id);
      await expect(control.locator("option:checked")).toHaveText(person.name);
    }
  };
  await verify(buyer);
  await update(team, {
    kind: "people",
    action: "rename",
    id: buyer.id,
    name: "Wesley",
  });
  await verify({ ...buyer, name: "Wesley" });
  await update(team, { kind: "people", action: "archive", id: buyer.id }, 409);
  await verify({ ...buyer, name: "Wesley" });
  await update(team, {
    kind: "people",
    action: "archive",
    id: buyer.id,
    transferTo: next.id,
  });
  await verify(next);
  expect(
    (await read(team)).people.find((p) => p.id === buyer.id).archived,
  ).toBe(true);
});
