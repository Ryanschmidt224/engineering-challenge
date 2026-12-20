import { expect, test } from "@playwright/test";
import { openDetails } from "./browser-section-helpers.mjs";
import { partHref } from "../assets/part-links.js";

async function standalonePart(context, request, baseURL) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const library = "/api/project-engine/library";
  const created = await context.request.post(library, {
    headers: { origin },
    data: {
      details: { name: "Mounting plate" },
      operationId: crypto.randomUUID(),
      expectedRevision: null,
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const {
    items: [part],
  } = await (await context.request.get(library)).json();
  return part;
}

test("a standalone part keeps a readable Change log in viewing mode", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const part = await standalonePart(context, request, baseURL);
  await page.goto(partHref(part));
  const log = page.locator('[data-section="part-conversations"]');
  const changes = page.locator('[data-section="part-changes"]');
  await openDetails(page.locator('[data-section="revisions-history"]'));
  await expect(log).toBeHidden();
  const newEntry = changes.getByRole("button", { name: "New entry" });
  await newEntry.click();
  const create = changes.getByRole("button", { name: "Log conversation" });
  await create.click();
  const dialog = page.getByRole("dialog", { name: "Log conversation" });
  const decision = dialog.getByLabel("Discussion or decision");
  await expect(decision).toBeFocused();
  await decision.fill("Leave the <slot> clear.");
  await dialog.getByLabel("Conversation date").fill("2025-03-15");
  await dialog.getByLabel("Participants").fill("Sam, Lee");
  await dialog.getByLabel("Next step").fill("Check the fixture.");
  const url = "https://example.test/meeting/42#slot";
  await dialog.getByLabel("Source link").fill(url);
  await dialog.getByRole("button", { name: "Save conversation" }).click();
  await expect(dialog).toBeHidden();
  await expect(log).toBeVisible();
  await expect(log).toContainText("Leave the <slot> clear.");
  await expect(log).toContainText("2025-03-15 · owner");
  await expect(log).toContainText("No release yet");
  await expect(log).toContainText("Sam, Lee");
  await expect(log).toContainText("Check the fixture.");
  await expect(
    log.getByRole("link", { name: "Open original conversation" }),
  ).toHaveAttribute("href", url);
  await page.getByRole("button", { name: "Done editing", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 800 });
  await page.reload();
  await openDetails(log);
  await expect(
    log.getByText("Leave the <slot> clear.", { exact: true }),
  ).toBeVisible();
  await newEntry.click();
  await expect(create).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Release for manufacture" }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBe(0);
});

test("History links both the conversation and release to the frozen copy", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const part = await standalonePart(context, request, baseURL);
  const { save } = await writer(context, baseURL, part);
  const release = await save("/releases", {
    whatChanged: "Set slot width",
    whyChanged: "Fixture clearance",
    occurrenceId: part.occurrenceId,
    fileIds: [],
  });
  await save("/conversations", {
    date: new Date().toISOString().slice(0, 10),
    summary: "Keep the fixture.",
  });
  await page.goto(partHref(part));
  const history = page.locator('[data-section="item-history"]');
  await openDetails(history);
  await history.getByRole("button", { name: "View all history" }).click();
  const type = page.getByLabel("Type", { exact: true });
  await type.selectOption("conversations");
  const rows = page.locator(".project-history-list [data-event-id]");
  await expect(rows).toHaveCount(1);
  await rows.click();
  const detail = page.locator(".project-history-detail");
  await expect(
    detail.getByRole("link", { name: "Released A" }),
  ).toHaveAttribute("href", new RegExp("release=" + release.releaseId + "$"));
  await detail.getByRole("button", { name: "Back to history" }).click();
  await type.selectOption("releases");
  await expect(rows).toContainText("Revision A released");
  await rows.click();
  await expect(detail).toContainText("Fixture clearance");
  await expect(
    detail.getByRole("button", { name: "Edit revision" }),
  ).toHaveCount(0);
  await detail.getByRole("link", { name: "View released revision" }).click();
  await expect(page).toHaveURL(
    new RegExp("release=" + release.releaseId + "$"),
  );
  await expect(page.locator(".part-release-view")).toContainText(
    "Current release",
  );
});

async function writer(context, baseURL, part) {
  const origin = new URL(baseURL).origin;
  const base = "/api/project-engine/projects/" + part.projectId;
  const state = await (await context.request.get(base + "/state")).json();
  let expectedRevision = state.project.revision;
  async function save(path, data) {
    const response = await context.request.post(
      base + "/items/" + part.itemId + path,
      {
        headers: { origin },
        data: { ...data, expectedRevision, operationId: crypto.randomUUID() },
      },
    );
    expect(response.ok(), await response.text()).toBe(true);
    const value = await response.json();
    expectedRevision = value.revision;
    return value;
  }
  return { save, origin, endpoint: base + "/items/" + part.itemId };
}

test("group each released topic with its summaries once and keep declines separate", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const part = await standalonePart(context, request, baseURL);
  const { save, origin, endpoint } = await writer(context, baseURL, part);
  const date = new Date().toISOString().slice(0, 10);
  const { changeId } = await save("/changes", {
    action: "request",
    what: "Relieve sharp edge",
    why: "Assembly clearance",
  });
  const url = partHref(part) + "&change=" + changeId;
  await save("/conversations", {
    date,
    summary: "Old thread link",
    sourceUrl: origin + url,
  });
  await save("/conversations", {
    date,
    summary: "Unrelated record",
    sourceUrl: "https://example.test" + url,
  });
  await save("/conversations", { date, summary: "New thread link", changeId });
  await save("/changes", { action: "accept", changeId });
  const { checklist } = await (
    await context.request.get(endpoint + "/changes")
  ).json();
  const release = await save("/releases", {
    occurrenceId: part.occurrenceId,
    whatChanged: "Increase edge clearance",
    whyChanged: "Clear the slide",
    checklist: {
      version: checklist.version,
      answers: Object.fromEntries(checklist.rows.map(({ id }) => [id, "no"])),
      impacts: {},
    },
  });
  await save("/conversations", { date, summary: "Shop confirmed release" });
  const second = await save("/changes", {
    action: "request",
    what: "Extend cut",
    why: "Trial request",
  });
  await save("/changes", {
    action: "decline",
    changeId: second.changeId,
    note: "Keep the contact face",
  });
  await page.goto(partHref(part));
  const history = page.locator('[data-section="revisions-history"]');
  await openDetails(history);
  const groups = history.locator(".part-release-list > div");
  const issued = groups.filter({ hasText: "Increase edge clearance" });
  await expect(issued).toContainText("Relieve sharp edge");
  await expect(issued).toContainText("Shop confirmed release");
  await expect(issued).not.toContainText("Unrelated record");
  await expect(
    issued.getByRole("link", { name: "Revision A" }),
  ).toHaveAttribute("href", new RegExp("release=" + release.releaseId + "$"));
  const linked = issued.locator(".timeline-linked");
  await expect(linked).toContainText("Conversations (2)");
  await openDetails(linked);
  await expect(linked).toContainText("New thread link");
  await expect(linked).toContainText("Old thread link");
  await expect(
    history.getByText("New thread link", { exact: true }),
  ).toHaveCount(1);
  const earlier = groups.filter({ hasText: "No linked release" });
  await expect(earlier.locator(".change-declined")).toContainText(
    "Keep the contact face",
  );
  await expect(earlier).toContainText("Unrelated record");
  await earlier.getByRole("link", { name: "Open Extend cut" }).click();
  const detail = page.locator('[data-section="part-changes"]');
  await expect(detail).toContainText("Request declined");
  await expect(
    detail.getByRole("button", { name: "Resubmit request" }),
  ).toBeVisible();
});
