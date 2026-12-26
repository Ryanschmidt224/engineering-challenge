import { test, expect } from "@playwright/test";

test.use({ hasTouch: true });

test.beforeEach(async ({ page, request, context, baseURL }) => {
  const { cookie } = await (await request.post("/__test__/reset")).json();
  const at = cookie.indexOf("=");
  await context.addCookies([
    {
      name: cookie.slice(0, at),
      value: cookie.slice(at + 1),
      url: new URL(baseURL).origin,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  await page.goto("/workshop.html");
  await expect(
    page.getByRole("button", { name: "About Catalog export" }),
  ).toBeVisible();
});

test("hover reveals additional information and clipped labels after a pause", async ({
  page,
}) => {
  // Use the real delegated handler with controls rendered after startup.
  await page.evaluate(() => {
    const panel = document.createElement("div");
    const button = (label, title) => {
      const control = document.createElement("button");
      control.textContent = label;
      control.title = title;
      panel.append(control);
      return control;
    };
    button("Compare parts", "  Compare   parts. ");
    const short = button(
      "Foothill Metals anodizing",
      "Foothill Metals anodizing",
    );
    short.style.cssText =
      "width:60px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
    button("▣", "Duplicate routing").id = "icon";
    const extra = button("Review route", "This change affects future jobs.");
    extra.setAttribute("aria-describedby", "other-description");
    document.body.prepend(panel);
  });
  const tip = page.locator("#bs-global-tooltip");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.clock.install();
  await button("Compare parts").hover();
  await page.clock.fastForward(700);
  await expect(tip).toBeHidden();
  await button("Foothill Metals anodizing").hover();
  await page.clock.fastForward(300);
  await expect(tip).toBeHidden();
  await page.clock.fastForward(400);
  await expect(tip).toHaveText("Foothill Metals anodizing");
  await expect(tip).toBeVisible();
  await page.locator("#icon").hover();
  await page.clock.fastForward(700);
  await expect(button("Duplicate routing")).toBeVisible();
  await expect(tip).toHaveText("Duplicate routing");
  const review = button("Review route");
  await review.hover();
  await page.clock.fastForward(700);
  await expect(tip).toHaveText("This change affects future jobs.");
  await expect(review).toHaveAttribute(
    "aria-describedby",
    "other-description bs-global-tooltip",
  );
  await review.click();
  await expect(tip).toBeHidden();
  await expect(review).toHaveAttribute("aria-describedby", "other-description");
  await page.keyboard.press("Shift+Tab");
  await expect(tip).toHaveText("Duplicate routing");
  await expect(tip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tip).toBeHidden();
  await review.evaluate((el) => {
    el.title = "The route changed.";
  });
  await page.keyboard.press("Tab");
  await expect(tip).toHaveText("The route changed.");
  await review.dispatchEvent("dragstart");
  await expect(tip).toBeHidden();
});

test("help buttons work on touch, ignore ordinary taps and stay in the active dialog", async ({
  page,
}) => {
  const help = page.getByRole("button", { name: "About Catalog export" });
  const tip = page.locator("#bs-global-tooltip");
  await help.tap();
  await expect(tip).toBeVisible();
  await expect(tip).toContainText(
    "Assembly records and Lessons Learned are not included",
  );
  await help.tap();
  await expect(tip).toBeHidden();
  await help.tap();
  await page.evaluate(() => window.dispatchEvent(new Event("scroll")));
  await expect(tip).toBeHidden();
  await page.evaluate(() => {
    const modal = document.createElement("dialog");
    const first = document.createElement("button");
    first.textContent = "Focus here";
    first.title = "Use this first.";
    const section = window.BSUI.section({
      title: "Route preferences",
      tooltip: "Applies to future releases.",
    });
    modal.append(first, section.root);
    document.body.append(modal);
    modal.showModal();
  });
  const modal = page.getByRole("dialog");
  await modal.getByRole("button", { name: "Focus here" }).tap();
  await expect(tip).toBeHidden();
  await modal.getByRole("button", { name: "About Route preferences" }).tap();
  await expect(modal.getByRole("tooltip")).toHaveText(
    "Applies to future releases.",
  );
  await expect(modal.locator("details")).toHaveJSProperty("open", false);
  await page.keyboard.press("Escape");
  await expect(tip).toBeHidden();
  await expect(modal).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(modal).toBeHidden();
});
