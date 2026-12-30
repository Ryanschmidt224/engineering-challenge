import { test, expect } from "@playwright/test";

test("My tasks hands work to the owner and lets an assigned buyer combine lots in a draft", async ({
  context,
  request,
  browser,
  page,
  baseURL,
}) => {
  const { origin } = new URL(baseURL);
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  const write = async (path, expectedRevision, data) => {
    const response = await api.post(path, {
      headers: { origin },
      data: { ...data, operationId: crypto.randomUUID(), expectedRevision },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const directory = await (await api.get("/api/team")).json();
  const team = await write("/api/team", directory.revision, {
    action: "add",
    kind: "vendors",
    name: "Valley Anodizing",
  });
  const wes = team.people.find((p) => p.name === "Wes");
  const granted = await write("/api/team", team.revision, {
    action: "departments",
    id: wes.id,
    departments: ["Machining", "Purchasing"],
  });
  const { inviteUrl } = await write("/api/team", granted.revision, {
    action: "invite",
    id: wes.id,
    email: "wes@example.test",
  });
  const projectId = crypto.randomUUID(),
    base = "/api/project-engine/projects/" + projectId;
  const project = await write(base, null, { name: "Machining" });
  const { itemId, occurrenceId, revision } = await write(
    base + "/items",
    project.revision,
    { details: { name: "Locator", fields: { supply: "made" } } },
  );
  const otherPart = await write(base + "/items", revision, {
    details: { name: "Saddle", fields: { supply: "made" } },
  });
  const ledger = await (await api.get("/api/inventory")).json();
  const step = (kind, label, ownerId, place, note) => ({
    id: crypto.randomUUID(),
    kind,
    label,
    ownerId,
    place,
    note,
  });
  const template = {
    id: crypto.randomUUID(),
    name: "Anodize",
    vendorId: team.addedId,
    steps: [
      step("move", "Clean and pack", wes.id, "B1 · Packed", "Label every bag."),
      step("buy", "Order service", team.ownerPersonId, "", "Owner instruction"),
      step("paper", "Finish paperwork", team.ownerPersonId),
    ],
  };
  const saved = await write("/api/inventory", ledger.revision, {
    action: "saveTemplate",
    template,
  });
  const { batchId } = await write("/api/inventory", saved.revision, {
    action: "startBatch",
    templateId: template.id,
    projectId,
    itemId,
    occurrenceId,
    quantity: 10,
    lot: "ABC-1",
    location: "A1 · Milled",
  });
  const teamContext = await browser.newContext({
    baseURL: origin,
    viewport: { width: 390, height: 844 },
  });
  try {
    const user = await teamContext.newPage();
    await user.goto(inviteUrl);
    await user
      .getByLabel("Password", { exact: true })
      .fill("batch-assignment-test");
    await user.getByLabel("Confirm password").fill("batch-assignment-test");
    await user.getByRole("button", { name: "Activate account" }).click();
    const row = user.locator("li.tasks-row");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("A1 · Milled → B1 · Packed");
    await expect(row).toContainText("ABC-1");
    await row.locator(".tasks-summary").click();
    await row.getByText("Instructions", { exact: true }).click();
    await expect(row).toContainText("Label every bag.");
    await expect(row.getByRole("link")).toHaveCount(0);
    expect(
      await user.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    const snapshot = await (await teamContext.request.get("/api/tasks")).json();
    expect(JSON.stringify(snapshot)).not.toMatch(
      /Ryan|Owner instruction|Order service|unitCents|stockId/,
    );
    await row.getByRole("button", { name: "Confirm on B1" }).click();
    await expect(row).toHaveCount(0);
    await page.goto("/tasks.html");
    await page.locator(".tasks-summary").click();
    const link = page.getByRole("link", { name: "Create PO" });
    await expect(link).toHaveAttribute("href", new RegExp("batch=" + batchId));
    await expect(page.locator("li.tasks-row")).toContainText("B1 · Packed");
    const response = await teamContext.request.post("/api/tasks", {
      headers: { origin },
      data: {
        action: "advanceBatch",
        batchIds: [batchId],
        operationId: crypto.randomUUID(),
        expectedRevision: (await (await api.get("/api/inventory")).json())
          .revision,
      },
    });
    expect(response.status()).toBe(404);

    const buyerTemplate = {
      ...template,
      id: crypto.randomUUID(),
      steps: [
        step("buy", "Purchase service", wes.id),
        step("paper", "Finish paperwork", team.ownerPersonId),
      ],
    };
    const buyerPlan = await write(
      "/api/inventory",
      (await (await api.get("/api/inventory")).json()).revision,
      {
        action: "saveTemplate",
        template: buyerTemplate,
      },
    );
    const batch = {
      action: "startBatch",
      templateId: buyerTemplate.id,
      projectId,
      quantity: 10,
      location: "B1 · Packed",
    };
    const first = await write("/api/inventory", buyerPlan.revision, {
      ...batch,
      itemId,
      lot: "ABC-2",
    });
    const second = await write("/api/inventory", first.revision, {
      ...batch,
      itemId: otherPart.itemId,
      lot: "ABC-3",
    });
    await user.reload();
    await expect(row).toHaveCount(2);
    await user.locator("#task-filter").click();
    await user.getByLabel("Search tasks").fill("ABC-2");
    await expect(row).toHaveCount(1);
    await row.locator(".tasks-summary").click();
    await row.getByText("Include other batches (1)").click();
    await row.getByRole("checkbox", { name: /Saddle.*ABC-3/ }).check();
    expect(
      await user.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    const draftRequest = user.waitForRequest(
      (r) => r.method() === "POST" && r.url().endsWith("/api/tasks"),
    );
    await row.getByRole("button", { name: "Create draft PO (2)" }).click();
    expect((await draftRequest).postDataJSON()).toEqual({
      action: "draftBatches",
      batchIds: [first.batchId, second.batchId],
      operationId: expect.any(String),
      expectedRevision: second.revision,
    });
    await expect(row).toContainText("The owner must enter the missing prices.");
    await expect(row).toContainText("2 lines");
    await expect(row.getByRole("button")).toHaveCount(0);
    await expect(row.getByRole("link")).toHaveCount(0);
    const allTasks = await (await teamContext.request.get("/api/tasks")).json();
    expect(JSON.stringify(allTasks)).not.toMatch(
      /Ryan|Owner instruction|unitCents|drawings|models|ABC-1.*Order service/,
    );
  } finally {
    await teamContext.close();
  }
});
