import { test, expect } from "@playwright/test";

const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const png = (name) => ({
  name: name + ".png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2GoAAAAASUVORK5CYII=",
    "base64",
  ),
});
const what = "Increase the leading chamfer";
const why = "Assembly reported binding";
const question = "Would this chamfer affect your fixture?";
const dimensions = "1.5 mm × 45°";
const second = "Will the pin gauge still fit?";
const more = "Is the opposite edge changing?";
const personPath = (id) => "/tasks.html?view=questions&person=" + id;
const openQuestion = async (page, id, prompt) => {
  await page.goto(personPath(id));
  await page.getByRole("link").filter({ hasText: prompt }).click();
  await expect(
    page.getByRole("heading", { name: prompt, exact: true }),
  ).toBeVisible();
};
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
  const part = await write("/api/project-engine/library", {
    details: { name: "Guide pin", fields: { supply: "made" } },
  });
  const root = "/api/project-engine/projects/" + part.projectId;
  const path = root + "/items/" + part.itemId;
  const { people } = await read("/api/team");
  const byName = (name) => people.find((p) => p.name === name).id;
  const wyatt = byName("Wyatt"),
    wes = byName("Wes"),
    opId = crypto.randomUUID();
  await write(
    path + "/manufacturing",
    {
      occurrenceId: part.occurrenceId,
      plan: {
        workOrders: true,
        operations: [
          {
            id: opId,
            title: "Mill",
            source: "in-house",
            assignee: "Wyatt",
            assigneeId: wyatt,
            details: [],
          },
        ],
        builds: [],
        quantity: null,
        rate: null,
      },
    },
    (await read(root + "/state")).project.revision,
    "PATCH",
  );
  const scope = () => read(path + "/changes");
  const snapshot = await scope();
  const requester = snapshot.personId;
  return {
    wyatt,
    wes,
    requester,
    scope,
    opId,
    url:
      "/project.html?partId=" +
      snapshot.partId +
      "&from=parts&newChange=inquiry&person=" +
      requester,
    create: () =>
      write(
        path + "/changes",
        {
          action: "inquiry",
          what,
          why,
          participantId: requester,
          routingVersion: snapshot.routingVersion,
          questions: [{ personId: wyatt, opId, question, dimensions }],
        },
        snapshot.revision,
      ),
  };
}

test("targeted questions, image isolation and correcting a one-click reply", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const f = await setup({ request, context, baseURL });
  await page.goto(f.url);
  const form = page.locator("form.inquiry-form");
  await form.getByLabel("Proposed change").fill(what);
  await form.getByLabel("Reason (optional)").fill(why);
  await form.getByLabel("Shared question (optional)").fill(second);
  await form.getByRole("checkbox", { name: "Wyatt" }).check();
  await form.getByRole("checkbox", { name: "Wes" }).check();
  const mill = form.getByRole("group", { name: "Wyatt" });
  await mill.getByLabel("Question for Wyatt").fill(question);
  await mill.getByLabel("Dimensions or detail").fill(dimensions);
  await mill
    .getByLabel("Marked images for Wyatt")
    .setInputFiles(png("fixture"));
  await form.getByLabel("Marked images for Wes").setInputFiles(png("gauge"));
  await button(form, "Send inquiry").click();
  await expect(page.locator(".inquiry-record")).toContainText(question);
  const initial = await f.scope();
  const original = initial.records[0];
  expect(original.questions).toHaveLength(2);
  const fixture = original.questions.find((q) => q.personId === f.wyatt);
  const gauge = original.questions.find((q) => q.personId === f.wes);
  expect(fixture.opId).toBe(f.opId);
  expect(fixture.fileIds).toHaveLength(1);
  expect(gauge.fileIds).toHaveLength(1);
  expect(gauge.fileIds[0]).not.toBe(fixture.fileIds[0]);

  await page.setViewportSize({ width: 390, height: 844 });
  await openQuestion(page, f.wyatt, question);
  const body = page.locator(".inquiry-body");
  const expand = page.getByText("View full inquiry", { exact: true });
  const zoom = button(page, "Enlarge marked detail 1");
  await expect(body).toContainText(dimensions);
  await expect(page.locator(".inquiry-heading")).toContainText("Mill");
  await expect(page.getByText(second, { exact: true })).toBeHidden();
  await expect(page.getByText(why, { exact: true })).toBeHidden();
  await expect(zoom).toHaveCount(1);
  await expect(zoom.locator("img")).toHaveAttribute(
    "src",
    new RegExp(fixture.fileIds[0]),
  );
  await zoom.click();
  const dialog = page.getByRole("dialog", { name: "Full-screen photo" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("img")).toHaveAttribute(
    "src",
    new RegExp(fixture.fileIds[0]),
  );
  await expect(button(dialog, "Next photo")).toHaveCount(0);
  await button(dialog, "Close full-screen photo").click();
  await expand.click();
  await expect(page.getByText(second, { exact: true })).toBeVisible();
  await expect(page.getByText(why, { exact: true })).toBeVisible();
  await expand.click();
  expect(await body.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await button(body, "No impact expected").click();
  await expect(page.getByText("Reply saved.")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Answered · 1" }),
  ).toBeVisible();
  await page.getByRole("link").filter({ hasText: question }).click();
  await button(body, "Edit reply").click();
  await button(body, "Changes expected").click();
  await body.getByText("Proposed alternative (optional)").click();
  await body
    .getByLabel("Proposed alternative")
    .fill("Keep the current chamfer on the rear edge.");
  await body.getByText("Work estimate (optional)").click();
  await body.getByLabel("Work needed").fill("Check fixture clearance.");
  await body.getByLabel("Estimated labor").fill("0");
  await button(body, "Update reply").click();
  await expect(page.getByText("Reply saved.")).toBeVisible();
  const updated = await f.scope();
  expect(updated.release).toBeNull();
  expect(updated.level).toBe(initial.level);
  expect(updated.records[0].state).toBe("open");
  const responses = updated.records[0].questions;
  expect(responses.find((q) => q.id === gauge.id).messages).toEqual([]);
  const messages = responses.find((q) => q.id === fixture.id).messages;
  expect(messages.map((r) => r.answer)).toEqual(["none", "changes"]);
  expect(messages[1]).toMatchObject({
    duration: 0,
    unit: "minutes",
    days: null,
    work: "Check fixture clearance.",
    alternative: "Keep the current chamfer on the rear edge.",
  });
  expect(errors).toEqual([]);
});

test("clarifications return to the original recipient before answering", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await setup({ request, context, baseURL });
  await f.create();
  await openQuestion(page, f.wyatt, question);
  const body = page.locator(".inquiry-body");
  await button(body, "Need more information").click();
  await body.getByLabel("What do you need to know?").fill(more);
  await button(body, "Send question").click();
  await expect(page.getByText("Reply saved.")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Waiting for information · 1" }),
  ).toBeVisible();
  await openQuestion(page, f.requester, more);
  await expect(body).toContainText(question);
  await expect(button(body, "No impact expected")).toHaveCount(0);
  await body.getByLabel("Your answer").fill("That edge stays the same.");
  await button(body, "Send reply").click();
  await expect(page.getByText("Reply saved.")).toBeVisible();
  await openQuestion(page, f.wyatt, question);
  await expect(body).toContainText("That edge stays the same.");
  await button(body, "No impact expected").click();
  await expect(page.getByText("Reply saved.")).toBeVisible();
  const item = (await f.scope()).records[0].questions[0];
  expect(item.state).toBe("answered");
  expect(item.messages.map((r) => r.answer)).toEqual([
    "info",
    "response",
    "none",
  ]);
});

test("a follow-up, a closing note and a converted inquiry preserve each question", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await setup({ request, context, baseURL });
  await page.goto(f.url);
  const form = page.locator("form.inquiry-form");
  await form.getByLabel("Proposed change").fill(what);
  await form.getByLabel("Reason (optional)").fill(why);
  await form.getByRole("checkbox", { name: "Wyatt" }).check();
  const enter = form.getByLabel("Question for Wyatt");
  await enter.fill(question);
  await button(form, "Add another question").click();
  await enter.nth(1).fill(second);
  await button(form, "Send inquiry").click();
  const detail = page.locator(".inquiry-record");
  await expect(detail).toContainText(second);
  const part = page.url();
  const first = detail.locator("article").filter({ hasText: question });
  await button(first, "Ask a follow-up").click();
  await first.getByLabel("Follow-up question").fill(more);
  await button(first, "Send question").click();
  await expect(first).toContainText(more);
  await openQuestion(page, f.wyatt, more);
  await expect(page.getByText(second, { exact: true })).toBeHidden();
  await button(page.locator(".inquiry-body"), "No impact expected").click();
  await expect(page.getByText("Reply saved.")).toBeVisible();
  await page.goto(part);
  await expect(detail).toContainText("1 of 2 answered");
  await button(page, "Close inquiry").click();
  const closing = "Proceed with the first edge only.";
  await page.getByLabel("Note (optional)", { exact: true }).fill(closing);
  await button(page, "Close inquiry").click();
  await expect(detail).toContainText(closing);
  await expect(detail.locator("form")).toHaveCount(0);
  await button(page, "Convert to change").click();
  await page.getByLabel("What changed").fill("Only increase the first chamfer");
  await button(page, "Initiate change").click();
  await expect(detail).toContainText("Original inquiry");
  await expect(detail).toContainText(what);
  await expect(detail).toContainText(closing);
  await expect(detail).toContainText("No impact expected");
  await expect(detail.locator("form")).toHaveCount(0);
  const current = await f.scope();
  expect(current.records).toHaveLength(1);
  expect(current.records[0].kind).toBe("change");
  expect(current.records[0].state).toBe("requested");
});
