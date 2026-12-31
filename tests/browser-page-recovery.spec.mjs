import { test, expect } from "@playwright/test";

const pageScript = /\/knowledge-page\.js$/;
const pageStyle = /\/(?:assets\/theme|static\/shared\/[^/]+\/knowledge)\.css$/;
const missing = (route) => route.fulfill({ status: 404, body: "" });
const search = (page) =>
  page.getByRole("searchbox", { name: "Search all knowledge" });
const retry = (page) =>
  page.getByRole("button", { name: "Reload page", exact: true });

for (const [kind, files] of [
  ["entry script", [pageScript]],
  ["stylesheet", [pageStyle]],
  ["both files", [pageScript, pageStyle]],
]) {
  test(
    "Knowledge recovers after a deployment retires " + kind,
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      for (const file of files) await page.route(file, missing, { times: 1 });
      let visits = 0;
      page.on("request", (req) => {
        if (req.isNavigationRequest()) visits++;
      });
      await page.goto("/knowledge.html?q=Inches#directory", {
        waitUntil: "commit",
      });
      await expect.poll(() => visits).toBe(2);
      await expect(search(page)).toHaveValue("Inches");
      await expect(
        page.getByRole("navigation", { name: "Main navigation" }),
      ).toHaveCSS("display", "flex");
      await expect(page).toHaveURL(/knowledge\.html\?q=Inches#directory$/);

      await expect(retry(page)).toHaveCount(0);
    },
  );
}
test("a persistent load failure stops after one retry and offers manual recovery", async ({
  page,
}) => {
  let visits = 0;
  page.on("request", (req) => {
    if (req.isNavigationRequest()) visits++;
  });
  await page.route(pageScript, missing);
  await page.goto("/knowledge.html", { waitUntil: "commit" });
  await expect(retry(page)).toBeVisible();
  expect(visits).toBe(2);
  await expect(
    page.getByRole("link", { name: "Go to Software" }),
  ).toHaveAttribute("href", "/software.html");
  await page.unroute(pageScript);
  await retry(page).click();
  await expect(search(page)).toBeVisible();
  await expect(retry(page)).toHaveCount(0);
  expect(visits).toBe(3);
});
