import { test, expect } from "@playwright/test";
const origin = "http://127.0.0.1:4173";
async function owner(context, request) {
  const { cookie } = await (
      await request.post("/__test__/reset?engine=1")
    ).json(),
    at = cookie.indexOf("=");
  await context.addCookies([
    {
      name: cookie.slice(0, at),
      value: cookie.slice(at + 1),
      url: origin,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
}
async function post(
  context,
  entity,
  record,
  expectedFamilyRevision = undefined,
) {
  const response = await context.request.post("/api/workshop", {
    headers: { origin },
    data: { entity, record, expectedRevision: null, expectedFamilyRevision },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).record;
}
for (const width of [390, 1440]) {
  test(
    "unused product delete and linked-template tooltip at " + width,
    async ({ page, context, request }, info) => {
      await page.setViewportSize({ width, height: 1000 });
      await owner(context, request);
      const family = await post(context, "family", {
        id: crypto.randomUUID(),
        name: "Unused template",
        category_id: null,
        kind: "part",
        description: "",
        notes: "",
        fields: [],
      });
      const product = await post(
        context,
        "product",
        {
          id: crypto.randomUUID(),
          family_id: family.id,
          name: "Unused product",
          manufacturer: "",
          mpn: "",
          supplier_links: [],
          notes: "",
          field_values: {},
        },
        family.revision,
      );
      await page.goto(
        "/workshop.html?family=" + family.id + "&product=" + product.id,
      );
      const deletion = page.getByRole("button", {
        name: "Delete product",
        exact: true,
      });
      await expect(deletion).toHaveAttribute("aria-disabled", "false");
      await deletion.click();
      const dialog = page.getByRole("dialog", {
        name: "Delete product",
        exact: true,
      });
      await expect(dialog).toContainText("Unused product");
      const confirmDelete = dialog.getByRole("button", {
        name: "Delete product",
        exact: true,
      });
      await expect(confirmDelete).toHaveCSS(
        "background-color",
        "rgb(168, 63, 62)",
      );
      await expect(confirmDelete).toHaveCSS("color", "rgb(255, 255, 255)");
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(deletion).toBeVisible();
      await deletion.click();
      await dialog
        .getByRole("button", { name: "Delete product", exact: true })
        .click();
      await expect(dialog).not.toBeVisible();
      await expect(
        page.getByRole("button", { name: "Delete template", exact: true }),
      ).toHaveAttribute("aria-disabled", "false");
      const saved = await (await context.request.get("/api/workshop")).json();
      expect(saved.products.some((p) => p.id === product.id)).toBe(false);
      await page.goto("/workshop.html?family=f-resistor");
      const linked = page.getByRole("button", {
        name: "Delete template",
        exact: true,
      });
      await expect(linked).toHaveAttribute("aria-disabled", "true");
      await expect(linked).toHaveAttribute(
        "title",
        /other items or saved revisions/,
      );
      await linked.hover();
      await expect(linked).toHaveCSS("opacity", "0.5");
      await page.screenshot({
        path: info.outputPath("disabled-template-delete.png"),
      });
    },
  );
  test(
    "unused lesson delete and saved link refusal at " + width,
    async ({ page, context, request }) => {
      await page.setViewportSize({ width, height: 1000 });
      await owner(context, request);
      const create = async (happened) => {
        const id = crypto.randomUUID();
        const response = await context.request.post("/api/lessons-learned", {
          headers: { origin },
          data: {
            record: { id, happened, steps: [], resolution: null },
            expectedRevision: null,
            operationId: crypto.randomUUID(),
          },
        });
        expect(response.ok(), await response.text()).toBe(true);
        return id;
      };
      const id = await create("Unused lesson");
      await page.goto("/knowledge.html");
      await page
        .locator(".ib-list__items")
        .getByRole("button", { name: "Unused lesson", exact: true })
        .click();
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      const deletion = page.getByRole("button", {
        name: "Delete lesson",
        exact: true,
      });
      await expect(deletion).toHaveAttribute("aria-disabled", "false");
      await deletion.click();
      const dialog = page.getByRole("dialog", {
        name: "Delete lesson",
        exact: true,
      });
      await dialog
        .getByRole("button", { name: "Delete lesson", exact: true })
        .click();
      await expect(dialog).not.toBeVisible();
      expect(
        (
          await (await context.request.get("/api/lessons-learned")).json()
        ).bits.some((b) => b.id === id),
      ).toBe(false);
      await create("Referenced lesson");
      await create("Read [[Referenced lesson]] first");
      await page.reload();
      await page
        .locator(".ib-list__items")
        .getByRole("button", { name: "Referenced lesson", exact: true })
        .click();
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      await expect(
        page.getByRole("button", { name: "Delete lesson", exact: true }),
      ).toHaveAttribute("aria-disabled", "true");
      await expect(
        page.getByRole("button", { name: "Delete lesson", exact: true }),
      ).toHaveAttribute("title", /other items or saved revisions/);
    },
  );
}
