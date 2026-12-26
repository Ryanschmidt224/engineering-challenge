import { expect, test } from "@playwright/test";

const queue = "/tasks.html?view=reviews";
const engine = "/api/project-engine";
const button = (root, name) => root.getByRole("button", { name, exact: true });
const select = (root, name) =>
  root.getByRole("combobox", { name, exact: true });
const fits = (page) =>
  expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    )
    .toBeLessThanOrEqual(0);
const row = (page, op) => page.locator('[data-review-op="' + op.id + '"]');
const operation = (title, department) => ({
  id: crypto.randomUUID(),
  title,
  department,
  assignee: "Wyatt",
  source: "in-house",
  details: [
    {
      id: crypto.randomUUID(),
      kind: "procedure",
      value: "Locate from face A.",
    },
  ],
});

async function fixture({ request, context, baseURL }) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  const call = async (path, data, method = data ? "POST" : "GET") => {
    const response = await api.fetch(path, {
      method,
      ...(data && {
        data: { ...data, operationId: crypto.randomUUID() },
        headers: { origin: baseURL },
      }),
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const { projectId, itemId, occurrenceId, revision } = await call(
    engine + "/library",
    {
      details: { name: "Guide plate", fields: { supply: "made" } },
      expectedRevision: null,
    },
  );
  const base = engine + "/projects/" + projectId;
  const part = base + "/items/" + itemId;
  const mill = operation("Rough mill", "Mill");
  const inspect = operation("Gauge bore", "Inspection");
  const current = async () => (await call(base + "/state")).project.revision;
  await call(
    part + "/manufacturing",
    {
      expectedRevision: revision,
      occurrenceId,
      plan: {
        workOrders: true,
        operations: [mill, inspect],
        builds: [],
        quantity: null,
        rate: null,
      },
    },
    "PATCH",
  );
  const responsibilities = engine + "/responsibilities";
  const team = await call(responsibilities);
  const person = (name) => team.people.find((p) => p.name === name).id;
  const wes = person("Wes");
  const ryan = person("Ryan");
  const transfer = async (ownerId) =>
    call(responsibilities, {
      action: "transfer",
      ownerId,
      revision: (await call(responsibilities)).revision,
      ids: [team.records.find((r) => r.operationId === inspect.id).id],
    });
  await transfer(wes);
  const { partId } = await call(part + "/changes");
  const release = async (whatChanged) =>
    call(part + "/releases", {
      expectedRevision: await current(),
      occurrenceId,
      fileIds: [],
      whatChanged,
      whyChanged: "Fit the new locating pin",
    });
  const start = async () =>
    call("/api/inventory", {
      expectedRevision: (await call("/api/inventory")).revision,
      action: "releaseWorkOrder",
      allowReviewHolds: true,
      expectedReleaseId: first.releaseId,
      partId,
      occurrenceId,
      quantity: 7,
      projectRevision: await current(),
    });
  const first = await release("Initial release");
  const approveMill = async () =>
    call(part + "/approvals", {
      expectedRevision: await current(),
      releaseId: first.releaseId,
      opId: mill.id,
      status: "unchanged",
      participantId: ryan,
    });
  return {
    inspect,
    mill,
    ryan,
    wes,
    partId,
    release,
    start,
    approveMill,
    transfer,
  };
}

async function decide(page, card, decision, note = "") {
  await select(card, "Review decision").selectOption(decision);
  if (note) await card.getByLabel("Review note", { exact: true }).fill(note);
  const updated = page.waitForResponse((res) =>
    res.url().endsWith(engine + "/reviews"),
  );
  await button(card, "Save review").click();
  expect((await updated).ok()).toBe(true);
  await expect(page.locator(".tasks-feedback")).toContainText("Review saved");
}

test("operation owner can find, defer and resolve a review when a work order arrives", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await fixture({ request, context, baseURL });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/tasks.html?view=inbox&person=" + f.ryan);
  const inboxRow = page.locator(".change-task-row[href*='view=reviews']");
  await expect(inboxRow).toHaveCount(1);
  await expect(inboxRow).toHaveAttribute(
    "href",
    new RegExp("opId=" + f.mill.id),
  );
  await inboxRow.click();
  await expect(row(page, f.mill)).toBeVisible();
  await page.goto(queue + "&person=" + f.ryan);
  const card = row(page, f.inspect);
  await expect(row(page, f.mill)).toBeVisible();
  await expect(card).toHaveCount(0);
  await select(page, "Person").selectOption(f.wes);
  await expect(card).toContainText("Not reviewed");
  await select(page, "Department").selectOption({ label: "Mill" });
  await expect(card).toHaveCount(0);
  await select(page, "Department").selectOption({ label: "Inspection" });
  await card.locator(":scope > summary").click();
  await expect(card).toContainText("Locate from face A.");
  await expect(card).toContainText("Reviewer · Wes");
  await fits(page);
  await decide(page, card, "deferred");
  await button(page, "Deferred").click();
  await expect(card).toContainText("Deferred");
  await f.approveMill();
  const { workOrderId } = await f.start();
  await page.goto(queue + "&person=" + f.wes);
  await expect(card).toContainText("Review required");
  await expect(card).toContainText("WO-1001");
  await page.getByRole("searchbox", { name: "Search reviews" }).fill("WO-1001");
  await card.locator(":scope > summary").click();
  await expect(select(card, "Review decision")).toBeVisible();
  await expect(card.locator('option[value="deferred"]')).toHaveCount(0);
  await decide(page, card, "attention", "Check gauge pin diameter");
  await expect(card).toContainText("Needs attention");
  await card.locator(":scope > summary").click();
  await expect(card).toContainText("Check gauge pin diameter");
  await decide(page, card, "unchanged");
  await button(page, "Approved").click();
  await expect(card).toContainText("Approved · No changes");
  await f.release("Increase bore to 9 mm");
  await page.goto(queue + "&person=" + f.ryan);
  const decision = page.locator(".review-holds a");
  await expect(decision).toContainText("Decision required");
  await expect(decision).toHaveAttribute(
    "href",
    "/inventory.html?job=" + workOrderId + "&run=1#manufacturing",
  );
  await fits(page);
  expect(errors).toEqual([]);
});

test("a direct review shows each intervening change and preserves earlier approvals", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await fixture({ request, context, baseURL });
  await f.approveMill();
  await f.release("Add entry chamfer");
  const current = await f.release("Increase bore to 9 mm");
  const id = f.mill.id;
  await page.goto(
    queue +
      "&partId=" +
      f.partId +
      "&releaseId=" +
      current.releaseId +
      "&opId=" +
      id,
  );
  const card = row(page, f.mill);
  await expect(card).toContainText("Changes since approval for Rev A");
  await expect(card).toContainText("Add entry chamfer");
  await expect(card).toContainText("Increase bore to 9 mm");
  await expect(
    card.getByRole("link", { name: "Open released Rev C" }),
  ).toHaveAttribute(
    "href",
    new RegExp("release=" + current.releaseId + "&opId=" + id),
  );
  await select(card, "Review decision").selectOption("approved");
  await card
    .getByLabel("Shop instructions", { exact: true })
    .fill("Use soft jaws");
  await decide(page, card, "approved");
  await expect(card).toContainText("Instructions B");
  await button(page, "Show all reviews").click();
  await button(page, "Earlier revisions").click();
  await expect(card.filter({ hasText: "Rough mill · Rev A" })).toContainText(
    "Approved · No changes",
  );
  await fits(page);
});

test("a transfer between queue and release reads requires a fresh view of the reviewer", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await fixture({ request, context, baseURL });
  await page.goto(queue + "&person=" + f.wes);
  const card = row(page, f.inspect);
  await expect(card).toContainText("Wes");
  await f.transfer(f.ryan);
  await card.locator(":scope > summary").click();
  await expect(card).toContainText("This review has changed.");
  await expect(button(card, "Save review")).toHaveCount(0);
  await page.reload();
  await expect(card).toHaveCount(0);
  await select(page, "Person").selectOption(f.ryan);
  await card.locator(":scope > summary").click();
  await expect(card).toContainText("Reviewer · Ryan");
});
