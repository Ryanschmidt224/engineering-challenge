import { test, expect } from "@playwright/test";
const button = (host, name) => host.getByRole("button", { name, exact: true });
test("manufacturing instructions share checklist and detailed steps without recording production", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  const origin = new URL(baseURL).origin;
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const project = crypto.randomUUID(),
    base = "/api/project-engine/projects/" + project;
  let revision = null;
  async function save(path, data, method = "POST") {
    const response = await context.request.fetch(base + path, {
      method,
      headers: { origin },
      data: {
        expectedRevision: revision,
        operationId: crypto.randomUUID(),
        ...data,
      },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    const result = await response.json();
    revision = result.revision;
    return result;
  }
  await save("", { name: "Setup sheets" });
  const { itemId, occurrenceId } = await save("/items", {
    details: { name: "Guide", fields: { supply: "made" } },
  });
  await save(
    "/items/" + itemId + "/manufacturing",
    {
      occurrenceId,
      plan: {
        workOrders: true,
        operations: [
          {
            id: crypto.randomUUID(),
            title: "Mill",
            source: "in-house",
            details: [],
            setups: [
              {
                id: crypto.randomUUID(),
                title: "Soft jaws",
                details: [
                  { id: crypto.randomUUID(), kind: "fixture", value: "Vise" },
                ],
              },
            ],
          },
        ],
        builds: [],
      },
    },
    "PATCH",
  );
  await page.goto(
    "/project.html?" +
      new URLSearchParams({ project, item: itemId, occurrence: occurrenceId }),
  );
  const view = page.locator('[data-section="manufacturing"]');
  const host = view.locator(".setup-instructions");
  const open = async () => {
    await view.locator(":scope > summary").click();
    await button(view, "Setup instructions").click();
  };
  await open();
  await expect(host).toContainText("Soft jaws");
  await button(host, "Detailed").click();
  await button(host.locator(".wi-entry").first(), "Add step").click();
  await host.getByLabel("Title", { exact: true }).fill("Check datum");
  await host.getByLabel("Checklist Note").fill("Face A");
  await host.getByLabel("Detailed Note").fill("Use the indicator.");
  await host.locator(".wi-step > summary").click();
  await button(view, "Manufacturing setup").click();
  await expect(host.getByLabel("Title", { exact: true })).toBeFocused();
  await button(host, "Save step").click();
  await expect(view.locator(".mfg-content")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await button(host, "Checklist").click();
  await expect(host).toContainText("Face A");
  await expect(host).not.toContainText("Use the indicator.");
  await expect(host.getByRole("checkbox").first()).toHaveCSS("width", "18px");
  await host.getByLabel("Complete entry: Check datum").check();
  await expect(host).toContainText("1 / 2 complete");
  await page.goto(page.url() + "&show=manufacturing&instructions=1");
  await expect(host).toContainText("1 / 2 complete");
  await button(host, "Open detailed instructions: Check datum").click();
  await expect(host).toContainText("Use the indicator.");
  await button(host, "Collapse all").click();
  await expect(host.locator(".wi-step[open]")).toHaveCount(0);
  await button(host, "Expand all").click();
  await expect(host.locator(".wi-step[open]")).toHaveCount(1);
  await button(host, "Edit step").click();
  await button(host, "Move up").click();
  await expect(host.locator(".wi-entry .wi-entry").first()).toContainText(
    "Check datum",
  );
  await button(host, "Edit step").click();
  await button(host, "Move down").click();
  await page.setViewportSize({ width: 390, height: 840 });
  await expect(host.locator(".wi-entry-body").last()).toContainText(
    "Use the indicator.",
  );
  await button(host, "Checklist").click();
  await button(host, "Clear checks").click();
  await expect(host).toContainText("0 / 2 complete");
  await expect(view.locator(".mfg-content")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  // The inline and full setup use the same checklist. Neither records a handoff.
  await button(view, "Manufacturing setup").click();
  await button(view, "Operation 1, Mill").click();
  await button(view, "General").click();
  const inline = view.locator(".mfg-operation .setup-instructions");
  const step = inline.getByLabel("Complete entry: Check datum");
  await expect(step).not.toBeChecked();
  await expect(step).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await step.check();
  await button(inline, "Detailed").click();
  await expect(inline).toContainText("Use the indicator.");
  await button(view, "Setup instructions").click();
  await expect(host).toContainText("1 / 2 complete");
  await expect(host.getByLabel("Complete entry: Check datum")).toBeChecked();

  const state = await (await context.request.get(base + "/state")).json();
  const [operation] = state.items.find((i) => i.id === itemId).fields
    .manufacturing.operations;
  expect(operation.progress).toBeUndefined();
  expect(operation.setups[0].details[1]).toMatchObject({
    title: "Check datum",
    checklistNote: "Face A",
    value: "Use the indicator.",
  });
});
