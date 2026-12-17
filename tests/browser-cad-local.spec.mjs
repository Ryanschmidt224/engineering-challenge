import { test, expect } from "@playwright/test";
const button = (root, name) => root.getByRole("button", { name, exact: true });
const link = (root, name) => root.getByRole("link", { name, exact: true });
const field = (root, name) => root.getByLabel(name, { exact: true });
async function expand(panel) {
  await expect(panel).toBeVisible();
  if ((await panel.getAttribute("open")) === null)
    await panel.locator(":scope > summary").click();
}
test.use({
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/142.0.0.0 Safari/537.36",
});
test("CAD links support a local path, a shared fallback, and a local folder without uploading files", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const project = crypto.randomUUID();
  const base = "/api/project-engine/projects/" + project;
  const write = async (path, expectedRevision, data) => {
    const response = await context.request.post(base + path, {
      headers: { origin },
      data: { ...data, operationId: crypto.randomUUID(), expectedRevision },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const created = await write("", null, { name: "Local drawings" });
  const part = await write("/items", created.revision, {
    details: { name: "Drive plate" },
  });
  const requests = [];
  page.on("request", (req) => {
    if (req.url().endsWith("/cad-metadata")) requests.push(req.postDataJSON());
  });
  await page.addInitScript(() =>
    localStorage.setItem("bs-project-home-view", "details"),
  );
  await page.goto(
    "/project.html?" +
      new URLSearchParams({
        project,
        item: part.itemId,
        occurrence: part.occurrenceId,
      }),
  );
  const cad = page.locator('[data-section="engineering-file"]');
  const dialog = page.getByRole("dialog");
  const path = "Engineering/Drive plate #2.SLDPRT";
  const token = Buffer.from(path).toString("base64url");
  const save = async () => {
    await button(dialog, "Save link").click();
    await expect(dialog).toBeHidden();
    await expand(cad);
  };
  await expand(cad);
  await button(cad, "Add local file").click();
  await expect(link(dialog, "Choose file")).toHaveAttribute(
    "href",
    "buildingschmidt://pick/file",
  );
  await expect(link(dialog, "Windows setup")).toHaveAttribute(
    "href",
    "/website-settings.html#dropbox",
  );
  await field(dialog, "Local path").fill("C:\\Dropbox\\Part.step");
  await button(dialog, "Save link").click();
  await expect(dialog).toContainText("relative to your Dropbox folder");
  await field(dialog, "Local path").fill(path);
  await expect(field(dialog, "File type")).toHaveValue("SLDPRT");
  await dialog.screenshot({ path: info.outputPath("choose.png") });
  await save();
  await page.reload();
  await expand(cad);
  await expect(link(cad, "Open locally")).toHaveAttribute(
    "href",
    "buildingschmidt://open/" + token,
  );
  await expect(link(cad, "Open folder")).toHaveAttribute(
    "href",
    "buildingschmidt://show/" + token,
  );
  expect(requests).toHaveLength(0);
  await button(cad, "Edit").click();
  const url = "https://www.dropbox.com/scl/fi/test/Plate.SLDPRT?dl=0";
  await field(dialog, "Dropbox link").fill(url);
  await save();
  await expect(link(cad, "Plate.SLDPRT")).toHaveAttribute("href", url);
  await button(cad, "Add local file").click();
  await field(dialog, "Local item").selectOption("folder");
  await expect(link(dialog, "Choose folder")).toHaveAttribute(
    "href",
    "buildingschmidt://pick/folder",
  );
  await field(dialog, "Local path").fill("Engineering/Releases");
  await save();
  await button(page, "Done editing").click();
  await expect(link(cad, "Open locally")).toHaveCount(2);
  await expect(link(cad, "Open locally").last()).toHaveAttribute(
    "href",
    /^buildingschmidt:\/\/folder\//,
  );
  await expect(link(cad, "Open folder")).toBeVisible();
  await cad.screenshot({ path: info.outputPath("local.png") });
  await page.setViewportSize({ width: 390, height: 850 });
  await expect(link(cad, "Plate.SLDPRT")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/project.html?project=" + project);
  const summary = page.locator('[data-section="summary-cad-files"]');
  await expand(summary);
  await expect(link(summary, "Open locally")).toHaveCount(2);
  const state = await (await context.request.get(base + "/state")).json();
  expect(state.files).toHaveLength(0);
  expect(
    state.items.find((i) => i.id === part.itemId).fields.cad_links[0],
  ).toMatchObject({ url, localPath: path });
  for (const data of requests) expect(data).toEqual({ url });
  await page.goto("/website-settings.html#dropbox");
  const panel = page.locator("#dropbox");
  await expect(link(panel, "Change Dropbox folder")).toHaveAttribute(
    "href",
    "buildingschmidt://setup/",
  );
  const zip = await link(panel, "Download Windows helper").getAttribute("href");
  const result = await context.request.get(zip);
  expect(result.ok()).toBe(true);
  expect((await result.body()).subarray(0, 2).toString()).toBe("PK");
});
