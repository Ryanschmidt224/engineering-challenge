import { test, expect } from "@playwright/test";

const inquiry = "Does the new chamfer affect the setup?";
const requestTitle = "Move the entry chamfer";
const base = "/api/project-engine";
const person = (page) =>
  page.getByRole("combobox", { name: "Person", exact: true });
const work = (page) =>
  page.getByRole("navigation", { name: "My Work", exact: true });
const tab = (page, name) =>
  page.locator(".work-tabs").getByRole("link", { name, exact: true });
const mode = (page, name) => page.getByRole("button", { name, exact: true });
const row = (page, prompt) =>
  page.locator(".change-task-row").filter({ hasText: prompt });

async function setup({ context, request, baseURL }) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const write = async (route, data) => {
    const res = await context.request.post(route, {
      headers: { origin },
      data: { ...data, operationId: crypto.randomUUID() },
    });
    expect(res.ok(), await res.text()).toBe(true);
    return res.json();
  };
  const { projectId, itemId } = await write(base + "/library", {
    expectedRevision: null,
    details: { name: "End cap", fields: { supply: "made" } },
  });
  const endpoint =
    base + "/projects/" + projectId + "/items/" + itemId + "/changes";
  const read = async () => (await context.request.get(endpoint)).json();
  const scope = await read();
  const find = (name) => scope.people.find((p) => p.name === name).id;
  const ryan = find("Ryan"),
    wes = find("Wes"),
    wyatt = find("Wyatt");
  const apply = async (data) => {
    const { revision, routingVersion } = await read();
    return write(endpoint, {
      ...data,
      expectedRevision: revision,
      routingVersion,
    });
  };
  const { changeId } = await apply({
    action: "inquiry",
    participantId: wyatt,
    what: requestTitle,
    question: inquiry,
    recipients: [ryan, wes],
  });
  const questionId = (await read()).records[0].questions.find(
    (q) => q.personId === wes,
  ).id;
  await apply({
    action: "reply",
    changeId,
    participantId: wes,
    questionId,
    answer: "none",
  });
  const requestResult = await apply({
    action: "request",
    participantId: wyatt,
    what: requestTitle,
    why: "Keep the gauging surface flat",
  });
  return {
    ryan,
    wyatt,
    wes,
    changeId,
    requestId: requestResult.changeId,
    partId: scope.partId,
  };
}

async function active(page, title) {
  await expect(
    page.getByRole("heading", { level: 1, name: "My Work", exact: true }),
  ).toBeVisible();
  await expect(work(page).getByRole("link")).toHaveCount(2);
  if (title !== "Manufacturing") {
    await expect(tab(page, "Administrative / Engineering")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(
      page
        .getByRole("navigation", { name: "Administrative and engineering" })
        .getByRole("link"),
    ).toHaveCount(3);
  }
  await expect(
    page
      .locator(".tasks-heading")
      .getByRole("combobox", { name: "Person", exact: true }),
  ).toBeVisible();
  await expect(tab(page, title)).toHaveAttribute("aria-current", "page");
  await expect(work(page).locator('[aria-current="page"]')).toHaveCount(1);
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    )
    .toBeLessThanOrEqual(0);
}

test("My Work keeps one person selected across tabs and follows a single sent thread per inquiry", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { ryan, wyatt, wes, changeId, requestId, partId } = await setup({
    context,
    request,
    baseURL,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/tasks.html");
  await active(page, "Manufacturing");
  await person(page).fill("Wyatt");
  await page.getByRole("option", { name: "Wyatt", exact: true }).click();

  await tab(page, "Administrative / Engineering").click();
  await active(page, "Tasks");
  await tab(page, "Responsibilities").click();
  await active(page, "Responsibilities");
  await expect(person(page)).toHaveValue(wyatt);
  await tab(page, "Inbox").click();
  await active(page, "Inbox");
  const type = () => page.getByRole("combobox", { name: "Inbox type" });
  await expect(type()).toHaveValue("inbox");
  await type().selectOption("reviews");
  await page.waitForURL(/view=reviews/);
  await active(page, "Inbox");
  await expect(type()).toHaveValue("reviews");
  await expect(person(page)).toHaveValue(wyatt);
  await type().selectOption("questions");
  await page.waitForURL(/view=questions/);
  await active(page, "Inbox");
  await expect(type()).toHaveValue("questions");
  await expect(person(page)).toHaveValue(wyatt);
  await expect(mode(page, "For me")).toHaveAttribute("aria-pressed", "true");
  await expect(row(page, inquiry)).toHaveCount(0);
  await mode(page, "Sent").click();
  await expect(mode(page, "Sent")).toHaveAttribute("aria-pressed", "true");
  await expect(row(page, inquiry)).toHaveCount(1);
  await expect(row(page, inquiry)).toContainText("1 of 2 answered");
  await expect(row(page, inquiry)).toHaveAttribute(
    "href",
    new RegExp("change=" + changeId),
  );
  await expect(row(page, inquiry)).toHaveAttribute(
    "href",
    new RegExp("partId=" + partId),
  );
  await page.reload();
  await expect(row(page, inquiry)).toContainText("1 of 2 answered");
  await mode(page, "For me").click();
  await expect(row(page, inquiry)).toHaveCount(0);

  await type().selectOption("changes");
  await page.waitForURL(/view=changes/);
  await active(page, "Inbox");
  await expect(type()).toHaveValue("changes");
  await expect(person(page)).toHaveValue(wyatt);
  await mode(page, "Sent").click();
  await expect(row(page, requestTitle)).toHaveCount(1);
  await expect(row(page, requestTitle)).toHaveAttribute(
    "href",
    new RegExp("change=" + requestId),
  );
  await person(page).selectOption(ryan);
  await expect(row(page, requestTitle)).toHaveCount(0);
  await mode(page, "For me").click();
  await expect(row(page, requestTitle)).toContainText("Review request");
  await page.setViewportSize({ width: 1440, height: 960 });
  await type().selectOption("questions");
  await page.waitForURL(/view=questions/);
  await active(page, "Inbox");
  await expect(type()).toHaveValue("questions");
  await expect(person(page)).toHaveValue(ryan);
  await expect(row(page, inquiry)).toHaveCount(1);
  await person(page).selectOption(wes);
  await expect(
    page.getByRole("heading", { name: "Answered · 1" }),
  ).toBeVisible();
  await tab(page, "Tasks").click();
  await active(page, "Tasks");
  await expect(person(page)).toHaveValue("Wes");
  await expect(page.locator("#task-filters")).toBeHidden();
  await page.locator("#task-filter").click();
  await expect(
    page.getByRole("combobox", { name: "Department", exact: true }),
  ).toHaveValue("");
});
