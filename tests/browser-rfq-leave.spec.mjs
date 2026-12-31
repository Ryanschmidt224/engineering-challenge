import { expect, test } from "@playwright/test";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
const confirm = (page) =>
  page.getByRole("dialog", { name: "Discard changes?" });
const instructions = "Inspect the bore.";

test.beforeEach(async ({ context, request, baseURL }) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
});

async function savedDraft(api, origin) {
  async function write(path, data) {
    const { revision } = await (await api.get(path)).json();
    const response = await api.post(path, {
      headers: { origin },
      data: {
        ...data,
        expectedRevision: revision,
        operationId: crypto.randomUUID(),
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  const { addedId } = await write("/api/team", {
    action: "add",
    kind: "vendors",
    name: "North Shop",
  });
  const { itemId } = await write("/api/inventory", {
    action: "saveItem",
    item: { sku: "P101", name: "Square", unit: "pcs", initialQuantity: 0 },
  });
  const { rfqId } = await write("/api/inventory", {
    action: "rfq",
    task: "draft",
    rfq: {
      vendors: [{ id: addedId }],
      scope: "finished",
      stockId: itemId,
      quantity: 3,
      revision: "A",
      due: "2090-03-01",
      instructions,
    },
  });
  return "/inventory.html?rfq=" + rfqId + "#quotes";
}

test("Back protects a new vendor request and returns to the vendor tab on discard", async ({
  page,
}) => {
  await page.goto("/inventory.html?rfq=new#quotes");
  const notes = field(page, "Instructions for vendors");
  await notes.fill(instructions);
  await button(page, "Back").press("Enter");
  await expect(confirm(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(notes).toHaveValue(instructions);
  await button(page, "Back").click();
  await button(confirm(page), "Discard changes").click();
  await expect(page).toHaveURL("/inventory.html?rfq=#quotes");
  await expect(
    page.getByRole("tab", { name: "Quote requests to vendors" }),
  ).toHaveAttribute("aria-selected", "true");
});

test("drawing selections remain protected while the RFQ form is hidden for review", async ({
  page,
  context,
  baseURL,
}) => {
  const url = await savedDraft(context.request, baseURL);
  await page.route("**/api/rfq?catalog=1", (route) =>
    route.fulfill({
      json: {
        catalog: [
          { name: "Fixture.pdf", projectId: "fixture", fileId: "drawing" },
        ],
      },
    }),
  );
  await page.goto(url);
  const drawing = field(page, "Fixture.pdf");
  await drawing.press("Space");
  await expect(drawing).toBeChecked();
  await button(page, "Review request").click();
  await expect(button(page, "Create vendor links")).toBeVisible();
  await page
    .getByRole("navigation", { name: "Orders", exact: true })
    .getByRole("link", { name: "Customer orders", exact: true })
    .click();
  await button(confirm(page), "Keep editing").click();
  await expect(page).toHaveURL(url);
  await button(page, "Edit request").click();
  await expect(drawing).toBeChecked();
  await button(page, "Back").click();
  await button(confirm(page), "Discard changes").click();
  await button(page, "Edit draft").click();
  await expect(drawing).not.toBeChecked();
  await button(page, "Back").click();
  await expect(button(page, "Edit draft")).toBeVisible();
});

test("a failed RFQ save keeps the draft guarded, a confirmed save releases it", async ({
  page,
  context,
  baseURL,
}) => {
  const url = await savedDraft(context.request, baseURL);
  await page.goto(url);
  const notes = field(page, "Instructions for vendors");
  await notes.fill("Use the revised fixture.");
  await page.route(
    "**/api/inventory",
    (route) =>
      route.fulfill({
        status: 503,
        json: { error: "Draft save unavailable." },
      }),
    { times: 1 },
  );
  await button(page, "Save draft").click();
  await expect(
    page.getByText("Draft save unavailable.", { exact: true }),
  ).toBeVisible();
  await button(page, "Refresh").click();
  await button(confirm(page), "Keep editing").click();
  await expect(notes).toHaveValue("Use the revised fixture.");
  await button(page, "Save draft").click();
  await expect(button(page, "Edit draft")).toBeVisible();
  await button(page, "Refresh").click();
  await expect(notes).toHaveValue("Use the revised fixture.");
  await expect(confirm(page)).toHaveCount(0);
});
