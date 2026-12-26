import { test, expect } from "@playwright/test";

const endpoint = "/api/project-engine/responsibilities";
const button = (page, name) => page.getByRole("button", { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
const list = (page, name) => page.getByRole("combobox", { name, exact: true });
const fits = (page) =>
  expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    )
    .toBeLessThanOrEqual(0);

async function fixture({ context, request, baseURL }) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (await request.post("/__test__/reset")).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  const read = async () => {
    const response = await api.get(endpoint);
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const write = async (path, data, method = "POST") => {
    const response = await api.fetch(path, {
      method,
      headers: { origin },
      data: { operationId: crypto.randomUUID(), ...data },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const create = async (name) => {
    const path = "/api/project-engine/projects/" + crypto.randomUUID();
    return { path, ...(await write(path, { name, expectedRevision: null })) };
  };
  const first = await create("Fixture build");
  const item = await write(first.path + "/items", {
    expectedRevision: first.revision,
    details: { name: "Pivot plate", fields: { supply: "made" } },
    build: { quantity: 2 },
  });
  const mill = {
    id: crypto.randomUUID(),
    title: "Mill",
    source: "in-house",
    assignee: "Wyatt",
    details: [],
  };
  await write(
    first.path + "/items/" + item.itemId + "/manufacturing",
    {
      expectedRevision: item.revision,
      occurrenceId: item.occurrenceId,
      plan: { operations: [mill], builds: [], quantity: null, rate: null },
    },
    "PATCH",
  );
  const other = await create("Bench tester");
  await write(other.path + "/library-items", {
    expectedRevision: other.revision,
    sourceProjectId: first.projectId,
    sourceItemId: item.itemId,
    sourceOccurrenceId: item.occurrenceId,
    build: { quantity: 5 },
  });
  const { records, people, revision } = await read();
  const parts = records.filter((entry) => entry.kind === "part");
  expect(parts).toHaveLength(1);
  const [part] = parts;
  expect(part.ownerId).toBeNull();
  expect(part.uses).toHaveLength(2);
  const person = (name) => people.find((p) => p.name === name).id;
  const assign = (ownerId) =>
    write(endpoint, { action: "transfer", revision, ids: [part.id], ownerId });
  return { part, read, assign, person, mill };
}

async function open(page) {
  await page.goto("/tasks.html");
  await page.getByRole("link", { name: "Engineering" }).click();
  await page
    .getByRole("link", { name: "Responsibilities", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Work Orders", exact: true, level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Responsibilities", exact: true }),
  ).toHaveAttribute("aria-current", "page");
}

test("an operation responsibility opens its own setup and links back to the part's tasks", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { read, part, mill } = await fixture({ context, request, baseURL });
  const { records } = await read();
  const operation = records.find((row) => row.operationId === mill.id);
  expect(operation.href).toBe(
    "/project.html?partId=" + part.id + "&from=parts&operation=" + mill.id,
  );
  await page.goto(operation.href);
  const setup = page.getByRole("region", { name: "Manufacturing setup" });
  await expect(setup).toBeVisible();
  await expect(
    setup.locator('.mfg-reveal[aria-expanded="true"]'),
  ).toContainText("Mill");
  await expect(page.locator(".project-tree")).toHaveCount(0);
  const taskLink = setup.locator(".mfg-task");
  await expect(taskLink).toHaveAttribute(
    "href",
    "/tasks.html?partId=" + part.id,
  );
  await taskLink.click();
  await expect(page.locator("#item-scope")).toContainText(part.number);
  await expect(page.locator("li.tasks-row").first()).toContainText("Mill");
  await button(page, "Show all parts").click();
  await expect(page).toHaveURL("/tasks.html");
});

for (const width of [390, 1440]) {
  test(
    "a flagged shared part follows its new owner without reassigning production at " +
      width,
    async ({ page, context, request, baseURL }) => {
      await page.setViewportSize({ width, height: 900 });
      const { read, part, person, mill } = await fixture({
        context,
        request,
        baseURL,
      });
      await open(page);
      await list(page, "Person").selectOption("unassigned");
      await button(page, "Parts").click();
      const row = page.locator('[data-responsibility-id="' + part.id + '"]');
      await expect(row).toContainText(part.number);
      await field(page, "Search responsibilities").fill(part.number);
      await button(row, part.name).click();
      await list(page, "Flag timing").selectOption("before_manufacture");
      const note = "Confirm clearance around the locating pin";
      await field(page, "Flag note").fill(note);
      await button(page, "Add flag").click();
      await expect(button(page, "Resolve")).toBeVisible();
      await fits(page);
      await button(page, "Transfer ownership").click();
      await list(page, "New owner").selectOption(person("Wes"));
      const handoff = "Review before the next setup";
      await field(page, "Handoff note").fill(handoff);
      await expect(page.locator("main")).toContainText("Fixture build");
      await expect(page.locator("main")).toContainText("Bench tester");
      await fits(page);
      await button(page, "Confirm transfer").click();
      await page
        .getByRole("link", { name: "View Wes’s responsibilities" })
        .click();
      await expect(row).toBeVisible();
      await page.reload();
      await expect(list(page, "Person")).toHaveValue(person("Wes"));
      await button(row, part.name).click();
      await expect(page.locator("main")).toContainText(note);
      await expect(page.locator("main")).toContainText(handoff);
      await expect(button(page, "Resolve")).toBeVisible();
      await button(page, "Resolve").click();
      await expect(button(page, "Resolve")).toHaveCount(0);
      await fits(page);
      const { records } = await read();
      expect(records.find((r) => r.id === part.id)).toMatchObject({
        itemId: part.itemId,
        ownerId: person("Wes"),
        uses: part.uses,
        flags: [],
      });
      expect(records.find((r) => r.operationId === mill.id)).toMatchObject({
        ownerId: null,
        assignedTo: "Wyatt",
      });
      await page.getByRole("link", { name: "Open part", exact: true }).click();
      await expect(page.locator(".project-part-identity")).toContainText(
        part.number,
      );
      const query = new URL(page.url()).searchParams;
      expect(query.get("partId")).toBe(part.id);
      expect(query.has("project")).toBe(false);
      expect(query.get("from")).toBe("parts");
    },
  );
}

test("transferring a project leaves even its outgoing owner's shared parts unchecked by default", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { read, part, person, assign } = await fixture({
    context,
    request,
    baseURL,
  });
  await assign(person("Ryan"));
  await open(page);
  await list(page, "Person").selectOption("all");
  await button(page, "Projects").click();
  await field(page, "Select P1001 Fixture build").check();
  await button(page, "Transfer selected").click();
  await list(page, "New owner").selectOption(person("Wes"));
  const include = field(page, "Include " + part.number + " " + part.name);
  await expect(include).toBeVisible();
  await expect(include).not.toBeChecked();
  await button(page, "Confirm transfer").click();
  await expect(
    page.getByRole("link", { name: "View Wes’s responsibilities" }),
  ).toBeVisible();
  const { records } = await read();
  expect(records.find((r) => r.number === "P1001").ownerId).toBe(person("Wes"));
  expect(records.find((r) => r.number === "P1002").ownerId).toBe(
    person("Ryan"),
  );
  expect(records.find((r) => r.id === part.id).ownerId).toBe(person("Ryan"));
});
