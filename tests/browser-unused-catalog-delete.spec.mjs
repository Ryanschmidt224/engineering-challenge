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
    "unused product delete and linked-template dialog at " + width,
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
      await expect(deletion).toBeEnabled();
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
      ).toBeEnabled();
      const saved = await (await context.request.get("/api/workshop")).json();
      expect(saved.products.some((p) => p.id === product.id)).toBe(false);
      await page.goto("/workshop.html?family=f-resistor");
      const linked = page.getByRole("button", {
        name: "Delete template",
        exact: true,
      });
      await expect(linked).toBeEnabled();
      await linked.click();
      const blocked = page.getByRole("dialog", {
        name: "Delete template",
        exact: true,
      });
      await expect(blocked).toContainText(/other items or saved revisions/);
      await expect(
        blocked.getByRole("button", {
          name: "Delete unavailable",
          exact: true,
        }),
      ).toBeDisabled();
      const unavailable = blocked.getByRole("button", {
        name: "Delete unavailable",
        exact: true,
      });
      await expect(unavailable).toHaveCSS(
        "background-color",
        "rgb(224, 229, 235)",
      );
      await expect(unavailable).toHaveCSS("color", "rgb(78, 91, 105)");
      await expect(unavailable).toHaveCSS("opacity", "1");
      await expect(unavailable).toHaveCSS("cursor", "not-allowed");
      await expect(
        unavailable.locator('svg[aria-hidden="true"]'),
      ).toBeVisible();
      await expect(unavailable).toHaveAttribute(
        "aria-describedby",
        /delete-check-/,
      );
      await unavailable.hover({ force: true });
      await expect(unavailable).toHaveCSS(
        "background-color",
        "rgb(224, 229, 235)",
      );
      await page.screenshot({
        path: info.outputPath("linked-template-delete-dialog.png"),
      });
      await blocked
        .getByRole("button", { name: "Cancel", exact: true })
        .click();
    },
  );
  test(
    "unused lesson delete and saved link refusal at " + width,
    async ({ page, context, request }, info) => {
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
      await page.goto("/knowledge.html?view=lessons");
      await page
        .locator(".ib-list__items")
        .getByRole("button", { name: "Unused lesson", exact: true })
        .click();
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      const deletion = page.getByRole("button", {
        name: "Delete lesson",
        exact: true,
      });
      const archive = page.getByRole("button", {
        name: "Archive",
        exact: true,
      });
      await expect(archive).toHaveClass("ui-button");
      await expect(archive).toHaveCSS("border-top-style", "solid");
      await expect(archive).toHaveCSS("border-top-width", "1px");
      await expect(deletion).toHaveClass("ui-button ui-button--danger");
      await expect(deletion).toHaveCSS("background-color", "rgb(168, 63, 62)");
      await expect(deletion).toHaveCSS("color", "rgb(255, 255, 255)");
      const archiveBox = await archive.boundingBox(),
        deleteBox = await deletion.boundingBox();
      expect(archiveBox.height).toBe(deleteBox.height);
      await archive.click();
      const archiveDialog = page.getByRole("dialog", {
        name: "Archive lesson?",
        exact: true,
      });
      await archiveDialog
        .getByRole("button", { name: "Cancel", exact: true })
        .click();
      await deletion.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: info.outputPath("lesson-action-buttons.png"),
      });
      await expect(deletion).toBeEnabled();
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
      const linked = page.getByRole("button", {
        name: "Delete lesson",
        exact: true,
      });
      await expect(linked).toBeEnabled();
      await linked.click();
      await expect(dialog).toContainText(/other items or saved revisions/);
      await expect(
        dialog.getByRole("button", { name: "Delete unavailable", exact: true }),
      ).toBeDisabled();
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    },
  );
}
