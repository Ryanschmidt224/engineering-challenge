import { test, expect } from "@playwright/test";
import { openDetails } from "./browser-section-helpers.mjs";

const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
async function setup({ request, context, baseURL }) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  const read = async (path) => {
    const response = await api.get(path);
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const write = async (
    path,
    data,
    expectedRevision = null,
    method = "POST",
  ) => {
    const response = await api.fetch(path, {
      method,
      headers: { origin },
      data: { ...data, expectedRevision, operationId: crypto.randomUUID() },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const base = "/api/project-engine/projects/" + crypto.randomUUID();
  const project = await write(base, {
    name: "Spring latch",
    prefix: "SL",
    digits: 3,
  });
  const parent = await write(
    base + "/items",
    { details: { name: "Latch", is_assembly: true }, build: { quantity: 1 } },
    project.revision,
  );
  const item = await write(
    base + "/items",
    {
      details: { name: "Pin" },
      parentId: parent.occurrenceId,
      build: { quantity: 1 },
    },
    parent.revision,
  );
  const path = base + "/items/" + item.itemId + "/changes";
  const scope = await read(path);
  const owner = {
    participantId: scope.ownerId,
    routingVersion: scope.routingVersion,
  };
  const requestResult = await write(
    path,
    {
      ...owner,
      action: "request",
      what: "Increase the chamfer",
      why: "Make assembly easier",
      actions: [
        { text: "Check the stop", due: "manufacture", personId: scope.ownerId },
      ],
      recipients: [],
    },
    scope.revision,
  );
  await write(
    path,
    { ...owner, action: "accept", changeId: requestResult.changeId },
    requestResult.revision,
  );
  return {
    ...(await read(path)),
    url: "/project.html?partId=" + scope.partId + "&from=parts",
  };
}
for (const width of [1440, 390])
  test(
    "Owner checklist, related items and issued history at " + width + "px",
    async ({ page, request, context, baseURL }, info) => {
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.setViewportSize({ width, height: 900 });
      const { url, checklist } = await setup({ request, context, baseURL });
      await page.goto(url);
      const history = page.locator('[data-section="revisions-history"]');
      await openDetails(history);
      const start = button(history, "Release for manufacture");
      await start.click();
      const dialog = page.getByRole("dialog", { name: /Release .*Revision A/ });
      const release = button(dialog, "Release revision A");
      const confirm = dialog.getByRole("checkbox", {
        name: /confirm release of revision A/i,
      });
      await expect(
        dialog.getByLabel("What changed", { exact: true }),
      ).toHaveValue("Increase the chamfer");
      const progress = dialog.getByRole("radio", {
        name: "SolidWorks model · In process",
      });
      await progress.check();
      await button(dialog, "Save checklist").click();
      await expect(dialog).toContainText("Checklist saved.");
      await button(dialog, "Cancel").click();
      await start.click();
      await expect(progress).toBeChecked();
      await confirm.check();
      await release.click();
      await expect(dialog).toContainText(
        "Choose Yes or No for SolidWorks model",
      );
      await button(dialog, "Reset checklist").click();
      await expect(progress).not.toBeChecked();
      await expect(confirm).not.toBeChecked();
      for (const row of checklist.rows)
        await dialog
          .getByRole("radio", {
            name: row.label + " · " + (row.id === "model" ? "Yes" : "No"),
            exact: true,
          })
          .check();
      await dialog.screenshot({ path: info.outputPath("review.png") });
      await button(dialog, "Review related items (0/1)").click();
      const impacts = page.getByRole("dialog", { name: "Related items" });
      await button(impacts, "Accept all as unaffected").click();
      const affected = impacts.getByRole("radio", { name: /Latch · Affected/ });
      await affected.check();
      await expect(
        impacts.getByRole("link", { name: "Request change" }),
      ).toHaveAttribute("href", /fromChangeId=/);
      await impacts.screenshot({ path: info.outputPath("impacts.png") });
      await impacts.getByRole("radio", { name: /Latch · Unaffected/ }).check();
      await button(impacts, "Done").click();
      await dialog.getByLabel("Issued files (optional)").setInputFiles({
        name: "Pin.step",
        mimeType: "application/octet-stream",
        buffer: Buffer.from("STEP revision A"),
      });
      await confirm.check();
      await release.click();
      await expect(dialog).toBeHidden();
      await page
        .locator(".project-part-overview")
        .getByRole("link", { name: "Released A" })
        .click();
      const saved = page.locator('[data-section="release-checklist"]');
      await expect(saved).toContainText("Approved by");
      await expect(saved).toContainText("SolidWorks model");
      await expect(saved).toContainText("Unaffected");
      await expect(saved).toContainText("Check the stop");
      await expect(
        saved.getByRole("link", { name: "Review action" }),
      ).toHaveAttribute("href", /change=/);
      await expect(saved.getByRole("radio")).toHaveCount(0);
      expect(errors).toEqual([]);
    },
  );

test("an affected parent request opens in its own part, then links back to the saved review", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { url, records, checklist } = await setup({
    request,
    context,
    baseURL,
  });
  const target = url + "&change=" + records[0].id;
  await page.goto(target);
  const start = button(page, "Review release checklist");
  await start.click();
  const dialog = page.getByRole("dialog", { name: /Release .*Revision A/ });
  await button(dialog, "Review related items (0/1)").click();
  const impacts = page.getByRole("dialog", { name: "Related items" });
  await impacts.getByRole("radio", { name: /Latch · Affected/ }).check();
  await button(impacts, "Save checklist").click();
  await expect(impacts).toContainText("Checklist saved.");
  const popup = page.waitForEvent("popup");
  await impacts.getByRole("link", { name: "Request change" }).click();
  const related = await popup;
  await expect(related).toHaveURL(
    new RegExp("partId=" + checklist.related[0].partId),
  );
  const form = related.locator('[data-section="part-changes"]');
  await form.getByLabel("Requested change").fill("Check latch clearance");
  await form.getByLabel("Why").fill("The locating pin is larger");
  await button(form, "Send request").click();
  await expect(related).toHaveURL(/&change=/);
  const requestId = new URL(related.url()).searchParams.get("change");
  await related.close();
  await page.goto(target);
  await start.click();
  await expect(dialog).toContainText("Saved checklist restored.");
  await button(dialog, "Review related items (1/1)").click();
  await expect(
    impacts.getByRole("link", { name: "View linked request" }),
  ).toHaveAttribute("href", new RegExp("change=" + requestId));
});
