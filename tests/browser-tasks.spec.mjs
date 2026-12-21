import { test, expect } from "@playwright/test";
const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const op = (title, assignee, extra = {}) => ({
  id: crypto.randomUUID(),
  title,
  source: "in-house",
  assignee,
  details: [],
  ...extra,
});
async function setup({ request, context, origin }) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  const write = async (path, data, method = "POST") => {
    const response = await api.fetch(path, {
      method,
      headers: { origin },
      data,
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  const team = async (action, id, options = {}) => {
    const directory = await (await api.get("/api/team")).json();
    return write("/api/team", {
      action,
      id,
      expectedRevision: directory.revision,
      ...options,
    });
  };
  const create = async (name, part, operations) => {
    const projectId = crypto.randomUUID(),
      base = "/api/project-engine/projects/" + projectId;
    const project = await write(base, {
      operationId: crypto.randomUUID(),
      expectedRevision: null,
      name,
    });
    const item = await write(base + "/items", {
      operationId: crypto.randomUUID(),
      expectedRevision: project.revision,
      details: { name: part, fields: { supply: "made" } },
    });
    await write(
      base + "/items/" + item.itemId + "/manufacturing",
      {
        operationId: crypto.randomUUID(),
        expectedRevision: item.revision,
        occurrenceId: item.occurrenceId,
        plan: { operations, builds: [], quantity: null, rate: null },
      },
      "PATCH",
    );
    return { ...item, projectId, base };
  };
  const { addedId, people } = await team("add", undefined, {
    kind: "vendors",
    name: "Valley Anodizing",
  });
  const wes = people.find((p) => p.name === "Wes");
  const mill = op("Mill", "Ryan");
  const coat = op("Anodize", "Wes", {
    assigneeId: wes.id,
    vendor: "Valley Anodizing",
    vendorId: addedId,
    source: "outside",
    batchCost: 125,
  });
  const inspect = op("Inspect", "Ryan");
  const part = await create("Slip ring", "Bearing holder", [
    mill,
    coat,
    inspect,
  ]);
  await create("Fixture build", "Base plate", [op("Turn", "Wes")]);
  return { team, wes, part, mill, coat, inspect };
}
test("private invitation, two projects, a vendor handoff and revocation across independent sessions", async ({
  browser,
  context,
  request,
  page,
  baseURL,
}, testInfo) => {
  const origin = new URL(baseURL).origin;
  const { team, wes, part, mill, coat, inspect } = await setup({
    context,
    request,
    origin,
  });
  const ownerTasks = async () =>
    (await context.request.get("/api/tasks")).json();
  const turn = (await ownerTasks()).tasks.find((t) => t.title === "Turn");
  const turnRow = (page) =>
    page.locator('[data-task-id="' + turn.opId + '"] .tasks-summary strong');
  const { inviteUrl } = await team("invite", wes.id, {
    email: "wes@example.test",
  });
  const guest = await browser.newContext({
    baseURL: origin,
    viewport: { width: 390, height: 844 },
  });
  const user = await guest.newPage();
  try {
    const member = guest.request;
    expect((await member.get("/api/tasks")).status()).toBe(401);
    await user.goto(inviteUrl);
    await user
      .getByLabel("Password", { exact: true })
      .fill("disposable-wes-test");
    await user.getByLabel("Confirm password").fill("disposable-wes-test");
    await button(user, "Activate account").click();
    await expect(turnRow(user)).toHaveText(turn.partNumber || "—");
    expect(user.url()).not.toContain("invite=");
    await user.goto("/project.html");
    await expect(user).toHaveURL(/\/tasks\.html$/);
    await expect(turnRow(user)).toHaveText(turn.partNumber || "—");
    await user.goto("/tasks.html?view=changes&sent=1&person=" + wes.id);
    await expect(turnRow(user)).toHaveText(turn.partNumber || "—");
    await expect(user.getByRole("navigation")).toHaveCount(0);
    await expect(
      user.getByRole("link", { name: "Change requests" }),
    ).toHaveCount(0);
    await expect(user.getByRole("combobox", { name: "Person" })).toHaveCount(0);
    await user.goto("/tasks.html?view=reviews&person=" + wes.id);
    await expect(turnRow(user)).toHaveText(turn.partNumber || "—");
    await expect(user.getByRole("navigation")).toHaveCount(0);
    await expect(
      user.getByRole("link", { name: "Revision Reviews" }),
    ).toHaveCount(0);
    for (const path of [
      "/api/team",
      part.base + "/state",
      "/api/workshop",
      "/api/project-engine/settings",
      "/api/project-engine/responsibilities",
      "/api/project-engine/changes",
      "/api/project-engine/reviews",
      part.base + "/items/" + part.itemId + "/changes",
    ]) {
      expect((await member.get(path)).status()).toBe(401);
    }
    const scoped = await (await member.get("/api/tasks")).json();
    expect(scoped.tasks).toHaveLength(2);
    expect(JSON.stringify(scoped)).not.toMatch(/Ryan|Inspect|Mill|batchCost/);
    const { revision, occurrenceId, itemId, projectId } = (
      await ownerTasks()
    ).tasks.find((t) => t.opId === mill.id);
    const payload = {
      operationId: crypto.randomUUID(),
      expectedRevision: revision,
      occurrenceId,
      itemId,
      projectId,
      opId: mill.id,
      action: "complete",
    };
    expect(
      (
        await member.post("/api/tasks", { headers: { origin }, data: payload })
      ).status(),
    ).toBe(404);
    expect(
      (
        await context.request.post("/api/tasks", {
          headers: { origin: "https://elsewhere.test" },
          data: payload,
        })
      ).status(),
    ).toBe(403);
    await button(user, "Mark as read").click();
    await user.reload();
    await expect(turnRow(user)).toHaveText(turn.partNumber || "—");
    await expect(button(user, "Mark as read")).toHaveCount(0);
    await button(user, "Waiting").click();
    const row = user.locator('[data-task-id="' + coat.id + '"]');
    await expect(row).toContainText("Waiting for");
    await page.goto("/tasks.html");
    await expect(page.getByRole("combobox", { name: "Person" })).toHaveValue(
      "Ryan",
    );
    await page
      .locator('[data-task-id="' + mill.id + '"] .tasks-summary')
      .click();
    await button(page, "Complete").click();
    await expect(page.locator("#feedback")).toContainText("Wes · Anodize");
    await button(user, "Refresh").click();
    await button(user, "Ready").click();
    await expect(row).toContainText("New");
    await expect(row).toContainText("Valley Anodizing");
    await expect(row).toContainText("Ready to order");
    await row.locator(".tasks-summary").click();
    await expect
      .poll(() => user.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(390);
    await user.screenshot({ path: testInfo.outputPath("member.png") });
    for (const [label, stage] of [
      ["Mark ordered", "Ordered"],
      ["Mark received", "Received"],
    ]) {
      await button(row, label).click();
      await expect(row).toContainText(stage);
      expect(
        (await ownerTasks()).tasks.find((t) => t.opId === inspect.id).bucket,
      ).toBe("upcoming");
    }
    await button(row, "Complete").click();
    await expect(row).toHaveCount(0);
    await button(page, "Refresh").click();
    await expect(
      page.locator('[data-task-id="' + inspect.id + '"]'),
    ).toContainText("New");
    await page.getByRole("combobox", { name: "Person" }).clear();
    await button(page, "Completed").click();
    const done = page.locator('[data-task-id="' + coat.id + '"]');
    await done.locator(".tasks-summary").click();
    await expect(done).toContainText("Wes");
    await page.screenshot({ path: testInfo.outputPath("owner.png") });
    await button(done, "Reopen").click();
    await button(page.getByRole("dialog"), "Reopen").click();
    await expect(done).toHaveCount(0);
    await button(page, "Ready").click();
    await expect(done).toContainText("Received");
    await team("revoke", wes.id);
    expect((await member.get("/api/tasks")).status()).toBe(401);
    await button(user, "Refresh").click();
    await expect(button(user, "Sign in")).toBeVisible();
  } finally {
    await guest.close();
  }
});
