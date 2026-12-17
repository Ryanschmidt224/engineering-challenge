import { expect, test } from "@playwright/test";

async function openPart(page, context, request, baseURL) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const project = crypto.randomUUID();
  async function save(path, expectedRevision, data) {
    const response = await context.request.post(
      "/api/project-engine/projects/" + project + path,
      {
        headers: { origin },
        data: { operationId: crypto.randomUUID(), expectedRevision, ...data },
      },
    );
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  const created = await save("", null, { name: "Drive assembly" });
  const part = await save("/items", created.revision, {
    assignNumber: false,
    details: { name: "Bearing holder", part_number: "BH-240" },
  });
  await page.goto(
    "/project.html?" +
      new URLSearchParams({
        project,
        item: part.itemId,
        occurrence: part.occurrenceId,
      }),
  );
  await expect(page.locator(".project-part-title")).toHaveText(
    "Bearing holder",
  );
}

test("part photos and details stay full width and stacked as the tree and window resize", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  const size = (width) => page.setViewportSize({ width, height: 1080 });
  await size(1920);
  await openPart(page, context, request, baseURL);
  const sidebar = page.locator(".project-sidebar");
  const main = page.locator(".project-main");
  const photos = main.locator('[data-section="part-photo-section"]');
  const details = main.locator('[data-section="details"]');
  const section = main.locator('[data-section="manufacturing"]');
  const header = main.locator(".project-part-overview");
  const noOverflow = () =>
    expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      )
      .toBe(0);

  const stacked = async () => {
    const [area, above, below, next] = await Promise.all(
      [main, photos, details, section].map((panel) => panel.boundingBox()),
    );
    for (const panel of [above, below, next]) {
      expect(panel.x).toBe(area.x);
      expect(panel.width).toBe(area.width);
    }
    expect(below.y).toBeGreaterThanOrEqual(above.y + above.height);
    expect(next.y).toBeGreaterThanOrEqual(below.y + below.height);
  };

  const tree = await sidebar.boundingBox(),
    original = await main.boundingBox();
  expect(tree.x).toBe(20);
  expect(original.x).toBeGreaterThan(tree.x + tree.width);
  expect(original.x + original.width).toBe(1900);
  expect((await header.boundingBox()).height).toBeLessThan(100);
  expect((await header.boundingBox()).width).toBe(original.width);
  await stacked();

  await photos
    .getByLabel("Photo library files")
    .setInputFiles("assets/default-code-photo.webp");
  await expect(
    photos.getByRole("region", { name: "Photo viewer" }).locator("img"),
  ).toHaveAttribute("alt", "default-code-photo.webp");
  await expect(photos.locator("figure img")).toHaveCount(0);
  await expect(
    photos.getByLabel("Edit caption for default-code-photo.webp"),
  ).toBeVisible();
  await expect(
    photos.getByRole("button", { name: "Remove default-code-photo.webp" }),
  ).toBeVisible();
  await expect(photos.getByRole("button", { name: /Move photo/ })).toHaveCount(
    0,
  );
  await details.locator(":scope > summary").click();
  await expect(details).toHaveAttribute("open", "");
  await stacked();
  await page.screenshot({ path: info.outputPath("wide.png") });
  const togglePhotos = photos.locator(":scope > summary");
  const toggleDetails = details.locator(":scope > summary");
  for (const toggle of [
    togglePhotos,
    toggleDetails,
    togglePhotos,
    toggleDetails,
  ]) {
    await toggle.click();
    await stacked();
  }
  await expect(photos).toHaveAttribute("open", "");
  await expect(details).toHaveAttribute("open", "");
  const divider = page.getByRole("separator", {
    name: "Resize feature tree column",
  });
  await divider.press("End");
  expect((await sidebar.boundingBox()).width).toBeGreaterThan(tree.width);
  expect((await main.boundingBox()).width).toBeLessThan(original.width);
  await stacked();
  await size(1640);
  await stacked();
  await divider.press("Home");
  await stacked();
  for (const width of [2560, 1680, 1366, 1024, 768, 641, 390]) {
    await size(width);
    await noOverflow();
    await stacked();
  }
  await expect(sidebar).toBeHidden();
  await expect(header.getByLabel("Quantity", { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("phone.png") });
  await page.getByRole("button", { name: "Done editing", exact: true }).click();
  await expect(photos.locator(".part-photo-library")).toBeHidden();
  await expect(photos.locator(".part-photo-slot img")).toBeVisible();
  await noOverflow();
  await size(1920);
  if ((await details.getAttribute("open")) === null)
    await toggleDetails.click();
  await expect(photos).toHaveAttribute("open", "");
  await expect(details).toHaveAttribute("open", "");
  await stacked();
});
