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

test("part owner returns and declines, requester resubmits, concerns and actions are resolved", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const part = await standalonePart(context, request, baseURL);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.goto(partHref(part));
  const changes = page.locator('[data-section="part-changes"]');
  const click = (name) =>
    changes.getByRole("button", { name, exact: true }).click({ timeout: 4000 });
  const fill = (name, text) =>
    changes.getByLabel(name, { exact: true }).fill(text, { timeout: 4000 });
  await page.getByRole("button", { name: "Done editing", exact: true }).click();
  await openDetails(changes);
  await click("New entry");
  await click("Request change");
  await fill("Requested change", "Shorten shaft");
  await fill("Why", "Clear retaining ring");
  await click("Add action");
  await fill("Action needed", "Verify fit");
  await changes.getByLabel("Assigned to").selectOption({ index: 1 });
  await changes.getByLabel("Marked images (optional)").setInputFiles({
    name: "detail.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2GoAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await click("Send request");
  await click("Ask for details");
  await fill("Details needed", "What length?");
  await click("Ask for details");
  await click("Resubmit request");
  await fill("Requested change", "Shorten shaft 1 mm");
  await click("Resubmit request");
  await click("Decline request");
  await fill("Reason for declining", "Too short");
  await click("Decline request");
  await expect(changes.locator(".change-declined")).toContainText("Too short");
  await expect(changes.locator(".change-declined")).toHaveCSS(
    "background-color",
    "rgb(255, 241, 241)",
  );
  await page.reload();
  await click("Resubmit request");
  await fill("Requested change", "Shorten shaft 0.5 mm");
  await click("Resubmit request");
  await changes.getByRole("button", { name: "Marked detail 1" }).click();
  await page.getByRole("button", { name: "Close full-screen photo" }).click();
  await click("Accept into draft");
  await click("Accept into draft");
  await click("Complete");
  await click("Complete");
  await click("Raise a concern");
  await fill("Concern", "Fixture interference");
  await click("Send concern");
  await click("Proceed as planned");
  await fill("Decision reason", "Fixture cleared");
  await click("Proceed as planned");
  await expect(changes).toContainText("Fixture cleared");
  await expect(changes).toContainText("Review release checklist");
  await page.setViewportSize({ width: 390, height: 800 });
  await openDetails(changes.locator('[data-section="change-full"]'));
  await expect(changes).toContainText("Too short");
  expect(errors).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBe(0);
});

test("inquiry can close and convert without losing its discussion, linked requests work in both directions", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const part = await standalonePart(context, request, baseURL);
  const changes = page.locator('[data-section="part-changes"]');
  const click = (name) =>
    changes.getByRole("button", { name, exact: true }).click();
  await page.goto(partHref(part) + "&newChange=inquiry");
  await changes.getByLabel("Proposed change").fill("Reduce bore");
  await changes.getByLabel("Reason (optional)").fill("New shaft");
  await changes.getByLabel("Question (optional)").fill("Check the fit?");
  await changes.getByRole("checkbox", { name: "Wyatt" }).check();
  await click("Send inquiry");
  await click("Close inquiry");
  await changes.getByLabel("Note (optional)").fill("Confirmed at bench");
  await click("Close inquiry");
  await expect(changes).toContainText("Inquiry closed");
  const id = new URL(page.url()).searchParams.get("change");
  await click("Summarize in change log");
  const log = page.getByRole("dialog", { name: "Log conversation" });
  await expect(log.getByLabel("Source link (optional)")).toHaveValue(
    new RegExp("change=" + id),
  );
  await log.getByLabel("Discussion or decision").fill("No change to fixture.");
  await log.getByRole("button", { name: "Save conversation" }).click();
  await expect(
    changes
      .locator("[data-topic-notes]")
      .getByText("No change to fixture.", { exact: true }),
  ).toBeVisible();
  await click("Convert to change");
  await expect(changes.getByLabel("What changed")).toHaveValue("Reduce bore");
  await click("Initiate change");
  await click("Accept into draft");
  await click("Accept into draft");
  await expect(changes).toContainText("Accepted into draft");
  expect(new URL(page.url()).searchParams.get("change")).toBe(id);
  await expect(changes).toContainText("Check the fit?");
  await expect(changes).toContainText("Confirmed at bench");

  const library = "/api/project-engine/library";
  const result = await context.request.post(library, {
    headers: { origin: new URL(baseURL).origin },
    data: {
      details: { name: "Gauge" },
      operationId: crypto.randomUUID(),
      expectedRevision: null,
    },
  });
  expect(result.ok(), await result.text()).toBe(true);
  const { items } = await (await context.request.get(library)).json();
  const target = items.find((row) => row.name === "Gauge");
  await page.goto(
    partHref(target) +
      "&newChange=request&fromPartId=" +
      part.partId +
      "&fromChangeId=" +
      id,
  );
  await changes.getByLabel("Requested change").fill("Change gauge");
  await changes.getByLabel("Why").fill("Bore change");
  await click("Send request");
  await expect(changes).toContainText("Linked from");
  const toId = new URL(page.url()).searchParams.get("change");
  await openDetails(changes.locator('[data-section="change-full"]'));
  await changes.getByRole("link", { name: /Mounting plate/ }).click();
  await openDetails(changes.locator('[data-section="change-full"]'));
  await expect(changes.getByRole("link", { name: /Gauge/ })).toHaveAttribute(
    "href",
    new RegExp("change=" + toId),
  );
});
