import { test, expect } from "@playwright/test";

test("signing in opens the account home but preserves an explicit link", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const path = "/api/project-engine/directory-layout?directory=navigation";
  const saved = await request.put(path, {
    headers: { origin: baseURL, cookie },
    data: {
      expectedRevision: null,
      layout: { pins: [], home: "department-engineering" },
    },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  for (const [entry, destination] of [
    ["/", "/departments.html?department=engineering"],
    [
      "/departments.html?department=machining#free",
      "/departments.html?department=machining#free",
    ],
    ["/items.html", "/items.html"],
  ]) {
    await context.clearCookies();
    await page.goto(entry);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Owner account" });
    await dialog.getByLabel("Email").fill("owner@example.test");
    await dialog.getByLabel("Password").fill("disposable-test-password");
    await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(
      page.locator(".department-body, .items-heading"),
    ).toBeVisible();
    await expect(page).toHaveURL(baseURL + destination);
  }
});
