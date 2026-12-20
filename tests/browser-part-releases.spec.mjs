import { test, expect } from "@playwright/test";
import { openDetails } from "./browser-section-helpers.mjs";

const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const file = (name, contents) => ({
  name,
  mimeType: "application/octet-stream",
  buffer: Buffer.from(contents),
});
const uid = () => crypto.randomUUID();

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
      data: { ...data, expectedRevision, operationId: uid() },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const library = "/api/project-engine/library";
  const part = await write(library, {
    details: {
      name: "Bearing housing",
      fields: {
        supply: "made",
        cad_links: [
          {
            name: "Housing.step",
            id: uid(),
            kind: "file",
            url: "https://www.dropbox.com/scl/fi/sample/Housing.step?dl=1",
          },
        ],
      },
    },
  });
  const base = "/api/project-engine/projects/" + part.projectId;
  const path = base + "/items/" + part.itemId;
  const state = () => read(base + "/state");
  const team = await read("/api/team");
  const mill = {
    id: uid(),
    title: "Mill",
    source: "in-house",
    assignee: "Ryan",
    assigneeId: team.people.find((person) => person.name === "Ryan").id,
    details: [
      { id: uid(), kind: "procedure", value: "Locate from the 8 mm bore." },
    ],
  };
  await write(
    path + "/manufacturing",
    {
      occurrenceId: part.occurrenceId,
      plan: {
        workOrders: true,
        operations: [mill],
        builds: [],
        quantity: null,
        rate: null,
      },
    },
    (await state()).project.revision,
    "PATCH",
  );
  const { partId } = (await read(library)).items.find(
    (row) => row.itemId === part.itemId,
  );
  return {
    state,
    url: "/project.html?partId=" + partId + "&from=parts",
    releases: () => read(path + "/releases"),
  };
}

for (const width of [1440, 390])
  test(
    "a part can be released, edited and reviewed independently at " +
      width +
      "px",
    async ({ page, request, context, baseURL }, info) => {
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.setViewportSize({ width, height: 920 });
      const f = await setup({ request, context, baseURL });
      await page.goto(f.url);
      const identity = page.locator(".project-part-overview");
      const history = page.locator('[data-section="revisions-history"]');
      await expect(identity).toContainText("Revision A (working draft)");
      await openDetails(history);
      const release = button(history, "Release for manufacture");
      await release.click();
      const dialog = page.getByRole("dialog", { name: /Release .*Revision A/ });
      const confirm = dialog.getByLabel("Confirm release of revision A");
      await expect(confirm).not.toBeChecked();
      await expect(dialog.getByLabel("CAD · Housing.step")).toHaveAttribute(
        "required",
        "",
      );
      await button(dialog, "Cancel").click();
      await expect(dialog).toBeHidden();
      expect((await f.releases()).releases).toEqual([]);

      await release.click();
      await dialog
        .getByLabel("What changed", { exact: true })
        .fill("8 mm pilot bore");
      await dialog
        .getByLabel("Why", { exact: true })
        .fill("Fit the new locating pin");
      await dialog
        .getByLabel("CAD · Housing.step")
        .setInputFiles(file("Housing.step", "STEP data for A"));
      await dialog
        .getByLabel("Issued files (optional)")
        .setInputFiles(file("Housing.nc", "CAM program for A"));
      await confirm.check();
      await dialog.screenshot({ path: info.outputPath("release-draft.png") });
      await button(dialog, "Release revision A").click();
      await expect(dialog).toBeHidden();
      await expect(identity).toContainText("Released A");
      await expect(identity).toContainText("Revision B (working draft)");
      await openDetails(history);
      await expect(
        history.getByRole("link", { name: "1 review pending" }),
      ).toBeVisible();
      await expect(button(history, "Create a Revision")).toHaveCount(0);
      await history.screenshot({
        path: info.outputPath("current-and-draft.png"),
      });

      await openDetails(page.locator('[data-section="details"]'));
      await button(page, "Edit part details").click();
      const edit = page.getByRole("dialog", { name: "Edit part details" });
      await edit
        .getByLabel("Description", { exact: true })
        .fill("Draft only, enlarge the bore to 9 mm");
      await button(edit, "Save").click();
      await expect(edit).toBeHidden();
      expect((await f.state()).items[0].fields.description).toContain("9 mm");
      await identity
        .getByRole("link", { name: "Released A", exact: true })
        .click();
      await expect(page).toHaveURL(/release=[a-f0-9-]+/);
      await expect(
        page.getByText("8 mm pilot bore", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText("Fit the new locating pin", { exact: true }),
      ).toBeVisible();
      await expect(page.getByText(/enlarge the bore/)).toHaveCount(0);
      await expect(button(page, "Edit part details")).toHaveCount(0);
      for (const [name, bytes] of [
        ["Housing.step", "STEP data for A"],
        ["Housing.nc", "CAM program for A"],
      ]) {
        const link = page.getByRole("link", { name, exact: true });
        await expect(link).toBeVisible();
        const href = await link.getAttribute("href");
        expect(href).toMatch(/^\/api\/project-engine\/projects\/.*\/files\//);
        const download = await context.request.get(href);
        expect(await download.text()).toBe(bytes);
      }
      const operation = page.locator('[data-section="release-operation"]');
      const summary = operation.locator(":scope > summary");
      await expect(summary).toContainText("Review required");
      await openDetails(operation);
      await expect(operation).toContainText("Locate from the 8 mm bore.");
      await page.screenshot({
        path: info.outputPath("issued-operation.png"),
        fullPage: true,
        animations: "disabled",
      });
      await button(operation, "Approve instructions").click();
      const review = page.getByRole("dialog", { name: "Approve instructions" });
      await review.getByLabel("Review note (optional)").fill("Locator checked");
      await button(review, "Approve revision A").click();
      await expect(review).toBeHidden();
      await expect(summary).toContainText("Approved");
      await page.reload();
      await expect(summary).toContainText("Approved");
      await openDetails(operation);
      await expect(operation).toContainText("Locator checked");
      await expect(button(operation, "Approve instructions")).toHaveCount(0);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
      ).toBe(0);
      await page.goto(f.url);
      await expect(identity).toContainText("Revision B (working draft)");
      await openDetails(history);
      await expect(
        history.getByRole("link", { name: "All operations approved" }),
      ).toBeVisible();
      await release.click();
      const second = page.getByRole("dialog", { name: /Release .*Revision B/ });
      await second
        .getByLabel("What changed", { exact: true })
        .fill("Increase bore to 9 mm");
      await second
        .getByLabel("Why", { exact: true })
        .fill("Assembly clearance");
      await second
        .getByLabel("CAD · Housing.step")
        .setInputFiles(file("Housing.step", "STEP data for B"));
      await second.getByLabel("Confirm release of revision B").check();
      await button(second, "Release revision B").click();
      await expect(second).toBeHidden();
      await expect(identity).toContainText("Released B");
      await expect(identity).toContainText("Revision C (working draft)");
      await openDetails(history);
      await expect(
        history.getByRole("link", { name: "1 review pending" }),
      ).toBeVisible();
      await history
        .getByRole("link", { name: "Released A", exact: true })
        .click();
      await expect(summary).toContainText("Approved");
      await page.getByRole("link", { name: "View current release B" }).click();
      await expect(summary).toContainText("Review required");
      await expect(
        page.getByText("Increase bore to 9 mm", { exact: true }),
      ).toBeVisible();
      await expect(page.getByRole("link", { name: "Housing.nc" })).toHaveCount(
        0,
      );
      expect(errors).toEqual([]);
    },
  );

test("a release dialog opened before another editor's save cannot issue unseen changes", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await setup({ request, context, baseURL });
  await page.goto(f.url);
  await openDetails(page.locator('[data-section="revisions-history"]'));
  await button(page, "Release for manufacture").click();
  const dialog = page.getByRole("dialog", { name: /Release .*Revision A/ });
  await dialog.getByLabel("Why", { exact: true }).fill("First articles");
  await dialog
    .getByLabel("CAD · Housing.step")
    .setInputFiles(file("Housing.step", "Version I reviewed"));
  await dialog.getByLabel("Confirm release of revision A").check();

  const other = await context.newPage();
  await other.goto(f.url);
  await openDetails(other.locator('[data-section="details"]'));
  await button(other, "Edit part details").click();
  const edit = other.getByRole("dialog", { name: "Edit part details" });
  await edit
    .getByLabel("Description", { exact: true })
    .fill("Changed in another tab");
  await button(edit, "Save").click();
  await expect(edit).toBeHidden();
  await other.close();

  await button(dialog, "Release revision A").click();
  await expect(dialog).toContainText(
    "Reopen the part to review the latest draft.",
  );
  await expect(dialog.getByLabel("Why", { exact: true })).toHaveValue(
    "First articles",
  );
  expect((await f.releases()).releases).toEqual([]);
  const state = await f.state();
  expect(state.items[0].fields.description).toBe("Changed in another tab");
  expect(state.items[0].revision_level).toBe(1);
});
