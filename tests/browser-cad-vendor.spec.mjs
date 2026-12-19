import { test, expect } from "@playwright/test";
const button = (root, name) => root.getByRole("button", { name, exact: true });
async function expand(section) {
  if ((await section.getAttribute("open")) === null)
    await section.locator(":scope > summary").click();
}
test("Vendor copies stay fixed alongside independent live and local links across a lost response", async ({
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
  const project = crypto.randomUUID(),
    api = "/api/project-engine/projects/" + project;
  async function create(path, expectedRevision, data) {
    const response = await context.request.post(api + path, {
      headers: { origin },
      data: { operationId: crypto.randomUUID(), expectedRevision, ...data },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  const state = await create("", null, { name: "Bearing tooling" });
  const url =
    "https://www.dropbox.com/scl/fi/test/bracket.step?rlkey=keep-me&dl=0";
  const link = {
    id: crypto.randomUUID(),
    url,
    localPath: "Tooling/Bracket.SLDPRT",
    kind: "file",
    name: "Bracket",
    revision: "B",
    description: "Released model",
  };
  const part = await create("/items", state.revision, {
    details: { name: "Bracket", fields: { cad_links: [link] } },
  });
  const location =
    "/project.html?" +
    new URLSearchParams({
      project,
      item: part.itemId,
      occurrence: part.occurrenceId,
    });
  await page.addInitScript(() =>
    localStorage.setItem("bs-project-home-view", "details"),
  );
  await page.goto(location);
  const section = page.locator('[data-section="engineering-file"]');
  await expand(section);
  const live = section.getByRole("table", { name: "Live Dropbox downloads" });
  const local = section.getByRole("table", { name: "Local Dropbox shortcuts" });
  await expect(
    live.getByRole("link", { name: "Download", exact: true }),
  ).toHaveAttribute("href", url.replace("dl=0", "dl=1"));
  await expect(section).toContainText("Check the revision");
  await expect(local).toContainText("Bracket.SLDPRT");
  const ids = [];
  await page.route("**/items/*/cad-sends", async (route) => {
    ids.push(route.request().postDataJSON().operationId);
    if (ids.length === 1) {
      await route.fetch();
      await route.abort("failed");
    } else await route.continue();
  });
  await button(section, "Record sent files").click();
  const dialog = page.getByRole("dialog", { name: "Record sent files" });
  await dialog.getByLabel("Vendor", { exact: true }).fill("Lake Precision");
  await dialog.getByLabel("PO number").fill("PO-1042");
  await dialog.getByLabel("Sent by").fill("Shop lead");
  await dialog.getByLabel("Notes").fill("Quote only");
  await expect(dialog.getByLabel("Revision")).toHaveValue("A");
  const model = Buffer.from("Model revision A"),
    drawing = Buffer.from("%PDF-1.7\r\n% Drawing A\r\n%%EOF\r\n");
  await dialog.getByLabel("Exact files sent").setInputFiles([
    {
      name: "bracket.step",
      mimeType: "application/octet-stream",
      buffer: model,
    },
    { name: "bracket.pdf", mimeType: "application/pdf", buffer: drawing },
  ]);
  await button(dialog, "Save record").click();
  await expect(dialog.getByRole("alert")).toContainText("unconfirmed");
  await button(dialog, "Save record").click();
  await expect(dialog).toBeHidden();
  expect(ids).toHaveLength(2);
  expect(ids[0]).toEqual(ids[1]);
  await expand(section);
  await button(live, "Remove link").click();
  const confirm = page.getByRole("dialog", { name: "Remove CAD link?" });
  await expect(confirm).toContainText("The local shortcut remains.");
  await button(confirm, "Remove link").click();
  await expect(confirm).toBeHidden();
  await page.reload();
  await expand(section);
  await expect(local).toContainText("Bracket.SLDPRT");
  await expect(live).toHaveCount(0);
  await button(page, "Done editing").click();
  const history = section.getByRole("table", { name: "Vendor history" });
  await expect(history).toContainText("Lake Precision");
  await button(history, "View record").click();
  await expect(history).toContainText("Quote only");
  const download = page.waitForEvent("download");
  await history
    .getByRole("link", { name: "Download copy of bracket.step" })
    .click();
  const saved = await download;
  const chunks = [];
  for await (const chunk of await saved.createReadStream()) chunks.push(chunk);
  expect(Buffer.concat(chunks)).toEqual(model);
  const current = await (await context.request.get(api + "/state")).json();
  expect(current.files).toHaveLength(2);
  expect(current.cad_sends).toHaveLength(1);
  await section.screenshot({ path: info.outputPath("cad-history.png") });
  await page.goto("/project.html?project=" + project);
  const summary = page.locator('[data-section="summary-cad-files"]');
  await expand(summary);
  await expect(
    summary.getByRole("table", { name: "Vendor history" }),
  ).toContainText("PO-1042");
  await page.setViewportSize({ width: 390, height: 850 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
