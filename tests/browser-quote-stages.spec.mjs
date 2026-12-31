import { expect, test } from "@playwright/test";

const customer = "Quotes for customers";
const vendor = "Quote requests to vendors";
const named = (scope, role, name) =>
  scope.getByRole(role, { name, exact: true });

for (const isVendor of [false, true]) {
  const type = isVendor ? vendor : customer;
  const other = isVendor ? customer : vendor;
  test(
    type + " keeps both tab rows on New and guards unsaved changes",
    async ({ page, context, request, baseURL }) => {
      const { cookie } = await (
        await request.post("/__test__/reset?engine=1")
      ).json();
      const [name, value] = cookie.split("=");
      await context.addCookies([
        { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
      ]);
      if (isVendor) await page.setViewportSize({ width: 390, height: 820 });

      await page.goto("/inventory.html#quotes");
      if (isVendor) await named(page, "tab", vendor).click();
      const stages = named(page, "group", "Quote stage");
      const create = named(stages, "link", "New");
      const active = named(stages, "link", "In process");
      const complete = named(stages, "link", "Complete");
      await create.click();
      const field = page.getByLabel(
        isVendor ? "Instructions for vendors" : "Customer",
        { exact: true },
      );
      await expect(field).toBeEditable();
      await expect(named(page, "tab", type)).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await expect(named(page, "tab", other)).toBeVisible();
      await expect(create).toHaveAttribute("aria-current", "page");
      await expect(active).toBeVisible();
      await expect(complete).toBeVisible();

      const text = isVendor ? "Inspect the bore." : "Sample Tooling";
      await field.fill(text);
      await create.click();
      await expect(field).toHaveValue(text);
      const dialog = page.getByRole("dialog");
      if (!isVendor) {
        await complete.click();
        // A second navigation can arrive before the previous dialog's
        // asynchronous close event. Reproduce both actions in one frame.
        await named(dialog, "button", "Continue editing").evaluate((stay) => {
          stay.click();
          document
            .querySelector('.trade-tabs a[aria-label="In process"]')
            .click();
        });
        await named(dialog, "button", "Continue editing").click();
        await expect(field).toHaveValue(text);
      }
      for (const leave of [
        () => named(page, "tab", other).click(),
        () =>
          named(page, "tab", type).press(isVendor ? "ArrowLeft" : "ArrowRight"),
        () => complete.click(),
      ]) {
        await leave();
        await named(
          dialog,
          "button",
          isVendor ? "Keep editing" : "Continue editing",
        ).click();
        await expect(field).toHaveValue(text);
        await expect(named(page, "tab", type)).toHaveAttribute(
          "aria-selected",
          "true",
        );
        await expect(create).toHaveAttribute("aria-current", "page");
      }

      if (isVendor) {
        await complete.click();
        await named(dialog, "button", "Discard changes").click();
        await expect(named(stages, "button", "Complete")).toHaveAttribute(
          "aria-pressed",
          "true",
        );
        await expect(
          page.getByText("No completed requests.", { exact: true }),
        ).toBeVisible();
      } else {
        await active.click();
        await named(dialog, "button", "Save draft and leave").click();
        await expect(named(stages, "button", "In process")).toHaveAttribute(
          "aria-pressed",
          "true",
        );
        await expect(page.locator(".sale-row")).toContainText(text);
      }
      await expect(field).toHaveCount(0);
      await named(page, "tab", other).click();
      await expect(named(page, "tab", other)).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await expect(
        page.getByRole("searchbox", {
          name: isVendor ? "Search quotes" : "Search RFQs",
        }),
      ).toBeVisible();
    },
  );
}
