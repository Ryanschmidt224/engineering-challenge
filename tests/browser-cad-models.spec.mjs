import { test, expect } from "@playwright/test";
const button = (root, name) => root.getByRole("button", { name, exact: true });
async function expand(section) {
  if ((await section.getAttribute("open")) === null)
    await section.locator(":scope > summary").click();
}
test("Saved CAD models retain distinct copies, optional reviews and a record of sends", async ({
  page,
  context,
  request,
  baseURL,
}) => {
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
  const part = await create("/items", state.revision, {
    details: { name: "Bracket" },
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
  const dialog = page.getByRole("dialog");
  async function begin(body, revision = "A") {
    await expand(section);
    await button(section, "Save model").click();
    await dialog
      .getByLabel("Model file")
      .setInputFiles({
        name: "bracket.step",
        mimeType: "application/octet-stream",
        buffer: Buffer.from(body),
      });
    await dialog.getByLabel("Revision", { exact: true }).fill(revision);
  }
  async function save() {
    await button(dialog, "Save copy").click();
    await expect(dialog).toBeHidden();
    await expand(section);
  }
  await begin("first model");
  await save();
  await expect(section).toContainText("Original model");
  await section
    .getByText("RFQ and PO release history", { exact: true })
    .click();
  await expect(section).toContainText("No issued packages for these copies.");
  await begin("second model");
  await expect(dialog).toContainText("This revision already exists.");
  await button(dialog, "Save copy").click();
  await expect(dialog.getByRole("alert")).toContainText(
    "Review the previous copy",
  );
  await dialog
    .getByLabel("Reason for keeping this revision")
    .fill("Corrected export");
  await dialog.getByRole("checkbox").check();
  await save();
  await expect(section).toContainText(
    "Same revision · file changed · Corrected export",
  );
  await begin("first model", "B");
  await save();
  const compare = section
    .locator("details")
    .filter({
      has: page.locator(":scope > summary", {
        hasText: "Compare saved models",
      }),
    })
    .last();
  await section.getByText("Compare saved models", { exact: true }).click();
  await expect(compare).toContainText("File contents differ");
  await section
    .getByLabel("Copy 1", { exact: true })
    .selectOption({ index: 2 });
  await expect(compare).toContainText("Exact file match.");
  const download = page.waitForEvent("download");
  await compare.getByRole("link").first().click();
  expect((await download).suggestedFilename()).toMatch(
    /^bracket Rev A .+\.step$/,
  );
  await button(section, "Record send").first().click();
  await dialog.getByLabel("Vendor", { exact: true }).fill("Machine shop");
  await dialog.getByLabel("Sent by").fill("Technician");
  await dialog.getByLabel("PartCheck status").selectOption("Complete");
  await dialog
    .getByLabel("PartCheck notes (internal)")
    .fill("Compared using desktop");
  await button(dialog, "Save record").click();
  await expect(dialog).toBeHidden();
  await expand(section);
  await expect(section).toContainText(
    "Sent to Machine shop · Technician · PartCheck · Complete · Compared using desktop",
  );
  await expect(button(section, "Record send")).toHaveCount(3);
});
