import { test, expect } from "@playwright/test";
import { assemblyFixture } from "./helpers/assembly-config.mjs";

test("Quote configuration starts with the exact numbered assembly and its own finished stock", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await assemblyFixture({ context, request, baseURL });
  const rootId = f.actuator.occurrenceId;
  const build = {
    id: crypto.randomUUID(),
    number: "A100-01",
    name: "100 mm",
    components: [f.rail, f.housing, f.cover].map(({ occurrenceId }) => ({
      occurrenceId,
      quantity: 1,
    })),
    operationIds: [],
  };
  const { config } = await f.post(
    "/items/" + f.actuator.itemId + "/assembly-configurations",
    {
      occurrenceId: rootId,
      config: {
        rootId,
        groups: [
          {
            name: "Rail",
            mode: "one",
            occurrenceIds: [f.rail.occurrenceId, f.long.occurrenceId],
          },
        ],
        blocked: [],
        builds: [build],
        defaultId: build.id,
      },
    },
  );
  const link = (name) => page.getByRole("link", { name, exact: true });
  const field = (name) => page.getByLabel(name, { exact: true });
  const open = async () => {
    await page.goto(await f.href(config.builds[0]));
    await link("Quote configuration").click();
  };
  await open();
  await expect(
    page.getByRole("heading", { name: "Track this configuration first" }),
  ).toBeVisible();
  await link("Open configuration inventory").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(field("Name")).toHaveValue(/100 mm/);
  await field("Opening quantity").fill("2");
  await field("Selling price (USD per unit)").fill("1795.50");
  await dialog.getByRole("button", { name: "Add item", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  const read = async () => (await context.request.get("/api/inventory")).json();
  const { items } = await read();
  expect(items).toHaveLength(1);
  expect(items[0].itemId).toBe(config.builds[0].itemId);
  await expect(field("Line type")).toHaveValue("stock");
  await expect(field("Part")).toHaveValue(items[0].id);
  await expect(field("Unit price ($)")).toHaveValue("1795.5");
  await expect(page.locator(".sale-stock")).toContainText("From stock1");
  await expect(page.locator(".sale-metrics").first()).toContainText(
    "$1,795.50",
  );
  await open();
  await expect(field("Part")).toHaveValue(items[0].id);
  expect((await read()).items[0].reserved).toBe(0);
});
