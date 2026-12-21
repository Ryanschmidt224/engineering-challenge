import { test, expect } from "@playwright/test";

const link = (page, name) => page.getByRole("link", { name, exact: true });
const button = (page, name) => page.getByRole("button", { name, exact: true });
const select = (page, name) =>
  page.getByRole("combobox", { name, exact: true });
const title = "Increase the entry chamfer";
const question = "Will a 1 mm chamfer clear the fixture?";
const second = "Do we need a different gauge?";
const engine = "/api/project-engine";
const fits = (page) =>
  expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    )
    .toBeLessThanOrEqual(0);

async function setup({ context, request, baseURL }) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (await request.post("/__test__/reset")).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  async function read(path) {
    const response = await api.get(path);
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  async function write(path, data, method = "POST") {
    const response = await api.fetch(path, {
      method,
      headers: { origin },
      data: { operationId: crypto.randomUUID(), ...data },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  const project = engine + "/projects/" + crypto.randomUUID();
  const initial = await write(project, {
    name: "Gauge setup",
    expectedRevision: null,
  });
  const item = await write(project + "/items", {
    expectedRevision: initial.revision,
    details: { name: "Guide plate", fields: { supply: "made" } },
    build: { quantity: 1 },
  });
  const path = project + "/items/" + item.itemId;
  const opId = crypto.randomUUID();
  await write(
    path + "/manufacturing",
    {
      occurrenceId: item.occurrenceId,
      expectedRevision: item.revision,
      plan: {
        operations: [
          {
            id: opId,
            title: "Mill",
            source: "in-house",
            assignee: "Wyatt",
            details: [],
          },
        ],
        builds: [],
        quantity: null,
        rate: null,
      },
    },
    "PATCH",
  );
  const endpoint = engine + "/responsibilities";
  const { records, people, revision } = await read(endpoint);
  const part = records.find((r) => r.kind === "part");
  const person = (name) => people.find((p) => p.name === name).id;
  const ryan = person("Ryan"),
    wyatt = person("Wyatt"),
    wes = person("Wes");
  await write(endpoint, {
    action: "transfer",
    revision,
    ids: [part.id],
    ownerId: ryan,
  });
  const apply = async (data) => {
    const { revision, routingVersion } = await read(path + "/changes");
    return write(path + "/changes", {
      expectedRevision: revision,
      routingVersion,
      ...data,
    });
  };
  await apply({
    action: "inquiry",
    what: "Confirm fixture clearance",
    participantId: ryan,
    questions: [
      { personId: wyatt, opId, question },
      { personId: wes, question: second },
    ],
  });
  const { changeId } = await apply({
    action: "request",
    participantId: wyatt,
    what: title,
    why: "Reduce binding",
    recipients: [wes],
    actions: [
      { personId: wyatt, opId, due: "manufacture", text: "Check the setup" },
    ],
  });
  return { part, itemId: item.itemId, opId, changeId, apply, ryan, wyatt, wes };
}

test("Inbox targets a single person's question and manufacturing links to the original part operation", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { part, itemId, opId, wyatt, wes } = await setup({
    context,
    request,
    baseURL,
  });
  await page.setViewportSize({ width: 390, height: 900 });
  const board = "/tasks.html?partId=" + part.id;
  await page.goto(board);
  await select(page, "Person").fill("Wyatt");
  await page.getByRole("option", { name: "Wyatt", exact: true }).click();
  await expect(page.locator("main")).not.toContainText(question);
  await expect(page.locator("main")).not.toContainText(second);
  await fits(page);
  await link(page, "Administrative / Engineering").click();
  const inbox = link(page, "Inbox");
  await expect(inbox).toHaveAttribute("aria-description", /Questions/);
  await inbox.click();
  await expect(select(page, "Inbox type")).toHaveValue("inbox");
  await expect(select(page, "Person")).toHaveValue(wyatt);
  await expect(page.getByText(question, { exact: true })).toBeVisible();
  await expect(page.locator("main")).not.toContainText(second);
  await fits(page);
  await select(page, "Person").selectOption(wes);
  await expect(page.locator("main")).toContainText(second);
  await expect(page.locator("main")).not.toContainText(question);
  await page.goto(board);
  await page.locator(".tasks-summary").click();
  await expect(button(page, "Request a change")).toHaveCount(0);
  const destination = await page.locator(".tasks-part a").getAttribute("href");
  const params = new URL(destination, page.url()).searchParams;
  expect(params.get("item")).toBe(itemId);
  expect(params.get("operation")).toBe(opId);
});

test("open requests follow transferred part ownership and decline is visibly distinct in the requester's queue", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { part, ryan, wyatt, wes, changeId, apply } = await setup({
    context,
    request,
    baseURL,
  });
  await page.goto(
    "/tasks.html?view=responsibilities&person=" + ryan + "&kind=part",
  );
  await select(page, "Flags").selectOption("inquiries");
  const item = page.locator('[data-responsibility-id="' + part.id + '"]');
  await expect(item).toContainText("1 open inquiry");
  await select(page, "Flags").selectOption("changes");
  await expect(item).toContainText("1 open change");
  await expect(link(item, title)).toHaveAttribute(
    "href",
    new RegExp("change=" + changeId),
  );
  await button(item, part.name).click();
  await button(page, "Transfer ownership").click();
  await select(page, "New owner").selectOption(wes);
  await button(page, "Confirm transfer").click();
  await link(page, "View Wes’s responsibilities").click();
  await expect(item).toContainText("1 open change");
  await button(item, part.name).click();
  await expect(link(page, second)).toHaveAttribute(
    "href",
    new RegExp("view=questions&person=" + wes),
  );
  await expect(link(page, question)).toHaveCount(0);
  await link(page, "Inbox").click();
  const row = page
    .locator(".change-task-row")
    .filter({ hasText: "Review request" });
  await expect(row).toContainText(title);
  await expect(row).toHaveAttribute("href", new RegExp("person=" + wes));
  await select(page, "Person").selectOption(ryan);
  await expect(row).toHaveCount(0);
  await select(page, "Person").selectOption(wes);
  await row.click();
  await expect(button(page, "Decline request")).toBeVisible();
  await apply({
    action: "decline",
    participantId: wes,
    changeId,
    note: "Needs more fixture clearance",
  });
  const findDecline = async () => {
    await page.goto("/tasks.html");
    await select(page, "Person").fill("Wyatt");
    await page.getByRole("option", { name: "Wyatt", exact: true }).click();
    await link(page, "Administrative / Engineering").click();
    await expect(link(page, "Inbox")).toHaveAttribute(
      "aria-description",
      /Questions/,
    );
  };
  await findDecline();
  const unread = await link(page, "Inbox").innerText();
  await link(page, "Inbox").click();
  await expect(page.locator(".change-task-declined")).toContainText(
    "Request declined",
  );
  await expect(page.locator(".change-task-links")).toContainText(question);
  await select(page, "Inbox type").selectOption("changes");
  await page.waitForURL(/view=changes/);
  await expect(page.locator(".change-task-declined")).toContainText(title);
  await expect(page.locator(".change-task-declined")).toContainText(
    "Needs more fixture clearance",
  );
  await expect(page.locator(".change-task-declined h2")).toHaveCSS(
    "background-color",
    "rgb(255, 241, 241)",
  );
  await expect(page.locator(".change-task-row")).toHaveCount(1);
  await findDecline();
  await expect(link(page, "Inbox")).not.toHaveText(unread);
});
