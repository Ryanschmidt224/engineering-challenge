import { test, expect } from "@playwright/test";
import { partHref } from "../assets/part-links.js";

test("a request can record work already done without losing the selected people, attachments or draft", async ({
  page,
  context,
  request,
  baseURL,
}) => {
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
      details: { name: "Clamp plate" },
      operationId: crypto.randomUUID(),
      expectedRevision: null,
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const {
    items: [part],
  } = await (await context.request.get(library)).json();
  const read = async () =>
    (
      await context.request.get(
        "/api/project-engine/projects/" +
          part.projectId +
          "/items/" +
          part.itemId +
          "/changes",
      )
    ).json();
  const original = await read();
  const href = partHref(part);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(href + "&newChange=request");
  const form = page.locator("form.change-form");
  const made = form.getByRole("checkbox", { name: "Change already made" });
  await expect(made).not.toBeChecked();
  const description = "Remove burr from the relief";
  await form.getByLabel("Requested change").fill(description);
  await form.getByLabel("Why").fill("Avoid scratching the workpiece");
  await form.getByRole("button", { name: "Add action" }).click();
  await form.getByLabel("Assigned to").selectOption({ label: "Wyatt" });
  await form.getByLabel("Action needed").fill("Inspect edge");
  await form.getByLabel("Due", { exact: true }).selectOption("manufacture");
  await form.getByRole("checkbox", { name: "Wes" }).check();
  const attachment = form.getByLabel("Marked images (optional)");
  await attachment.setInputFiles({
    name: "edge.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2GoAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await made.check();
  await expect(form.getByLabel("What changed")).toHaveValue(description);
  await expect(form.getByRole("checkbox", { name: "Wes" })).toBeChecked();
  await expect(form.getByRole("checkbox", { name: "Wyatt" })).toBeDisabled();
  await expect(attachment).toHaveValue(/edge.png/);
  const send = form.getByRole("button", { name: "Send change", exact: true });
  await send.click();
  await expect(form).toHaveCount(0);
  await expect(
    page.getByText("Change already made", { exact: true }),
  ).toBeVisible();
  const {
    records: [saved],
    level,
    release,
  } = await read();
  expect(level).toEqual(original.level);
  expect(release).toEqual(original.release);
  expect(saved.state).toBe("requested");
  expect(saved.history[0].action).toBe("initiate");
  expect(saved.actions[0]).toMatchObject({
    text: "Inspect edge",
    due: "manufacture",
    personName: "Wyatt",
  });
  expect(saved.fileIds).toHaveLength(1);
  expect(saved.recipients).toContain(
    original.people.find((person) => person.name === "Wes").id,
  );
  await page.goto(href + "&newChange=initiate");
  await expect(made).toBeChecked();
  await expect(send).toBeVisible();
  await form.getByLabel("What changed").fill("Increase corner radius");
  await form.getByLabel("Why").fill("Improve tool clearance");
  await attachment.setInputFiles({
    name: "empty.png",
    mimeType: "image/png",
    buffer: Buffer.from(""),
  });
  await send.click();
  await expect(form.getByRole("alert")).toContainText("Choose image files");
  await expect(send).toBeEnabled();
  await attachment.setInputFiles([]);
  await made.uncheck();
  await expect(form.getByLabel("Requested change")).toHaveValue(
    "Increase corner radius",
  );
  await form.getByRole("button", { name: "Send request", exact: true }).click();
  await expect(form).toHaveCount(0);
  const latest = await read();
  expect(
    latest.records.map((record) => record.history[0].action).sort(),
  ).toEqual(["initiate", "request"]);
});
