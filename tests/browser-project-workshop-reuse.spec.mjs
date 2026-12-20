import { test, expect } from "@playwright/test";
import { openProjectNavigation } from "./helpers/browser-project-navigation.mjs";

test("Workshop picker reuses a linked numbered item by default and offers an explicit independent copy", async ({
  page,
  baseURL,
  request,
  context,
}) => {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (await request.post("/__test__/reset")).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const familyId = crypto.randomUUID(),
    projectId = crypto.randomUUID();
  const library = "/api/project-engine/library",
    project = "/api/project-engine/projects/" + projectId;
  const post = async (url, data) => {
    const res = await context.request.post(url, {
      headers: { origin },
      data: {
        operationId: crypto.randomUUID(),
        expectedRevision: null,
        ...data,
      },
    });
    expect(res.ok(), await res.text()).toBe(true);
    return res.json();
  };
  await post("/api/workshop", {
    entity: "family",
    record: {
      id: familyId,
      name: "Sleeves",
      kind: "part",
      description: "",
      notes: "",
      fields: [
        {
          id: "sleeve-id",
          label: "Bore",
          type: "number",
          unit: "mm",
          choices: [],
        },
      ],
    },
  });
  const original = await post(library, {
    assignNumber: false,
    details: {
      name: "Short sleeve",
      part_number: "SLV44",
      kind: "part",
      fields: { supply: "purchased" },
    },
    workshop: {
      familyId,
      expectedFamilyRevision: 1,
      manufacturer: "Mill",
      mpn: "SL-9",
      fieldValues: { "sleeve-id": 9 },
    },
  });
  const projectInfo = await post(project, { name: "Guide assembly" });
  const assembly = await post(project + "/items", {
    expectedRevision: projectInfo.revision,
    details: { name: "Carrier", is_assembly: true },
  });
  const state = async () =>
    (await context.request.get(project + "/state")).json();
  const button = (root, name) =>
    root.getByRole("button", { name, exact: true });
  const picker = page.getByRole("dialog", {
    name: "Add Workshop part",
    exact: true,
  });
  const separate = picker.getByLabel(
    "Create a separate part with a new number",
    { exact: true },
  );
  const nameField = picker.getByLabel("Part Name (Specific)", { exact: true });
  const membership = page.getByRole("link", {
    name: "Workshop membership",
    exact: true,
  });
  const legacyURL =
    "/items.html?membership=" +
    original.itemId +
    "&project=" +
    original.projectId;
  async function openPicker() {
    await page.goto("/project.html?project=" + projectId);
    await openProjectNavigation(page);
    await button(
      page.getByRole("navigation", { name: "Feature tree" }),
      "New part",
    ).click();
    await button(page, "Import from Workshop").click();
    await picker.getByLabel("Search Workshop", { exact: true }).fill("SLV44");
    await picker
      .locator('[data-product-id="' + original.productId + '"]')
      .click();
    await expect(separate).not.toBeChecked();
    await expect(nameField).toBeHidden();
    await expect(picker).toContainText("Workshop-only changes");
  }
  await openPicker();
  await picker
    .getByLabel("Parent subassembly", { exact: true })
    .selectOption(assembly.occurrenceId);
  await picker.getByLabel("Quantity", { exact: true }).fill("4");
  await picker.getByLabel("Unit", { exact: true }).fill("ea");
  await button(picker, "Add to project").click();
  await expect(picker).not.toBeVisible();
  const pinned = await state();
  const { partId } = pinned.libraryItems.find(
    (item) =>
      item.projectId === original.projectId && item.itemId === original.itemId,
  );
  expect(partId).toMatch(/^[a-f0-9]{32}$/);
  const membershipURL = "/items.html?membership=1&partId=" + partId;
  const pin = pinned.items.find((item) => item.part_number === "SLV44");
  expect(pin.name).toBe("Short sleeve");
  expect(pinned.libraryLinks).toMatchObject([
    {
      item_id: pin.id,
      source_project_id: original.projectId,
      source_item_id: original.itemId,
    },
  ]);
  const placement = pinned.occurrences.find((row) => row.item_id === pin.id);
  expect(placement).toMatchObject({
    quantity: 4,
    unit: "ea",
    parent_id: assembly.occurrenceId,
  });
  expect(pinned.selections).toHaveLength(0);
  await page.goto(
    "/project.html?project=" +
      projectId +
      "&item=" +
      pin.id +
      "&occurrence=" +
      placement.id,
  );
  await expect(membership).toHaveAttribute("href", membershipURL);
  await membership.click();
  await expect(
    page.getByLabel("Include in Workshop", { exact: true }),
  ).toBeChecked();
  await page.goto(legacyURL);
  await expect(
    page.getByLabel("Include in Workshop", { exact: true }),
  ).toBeChecked();
  await page.goto(
    "/project.html?project=" +
      original.projectId +
      "&item=" +
      original.itemId +
      "&occurrence=" +
      original.occurrenceId,
  );
  const details = page.locator('[data-section="details"]');
  await details.locator(":scope > summary").click();
  await expect(membership).toHaveAttribute("href", membershipURL);
  await page.setViewportSize({ width: 390, height: 890 });
  await openPicker();
  await separate.check();
  await nameField.fill("Separate sleeve");
  const bore = picker.getByLabel("Bore (mm)", { exact: true });
  await expect(bore).toHaveValue("9");
  await bore.fill("10");
  await button(picker, "Add to project").click();
  await expect(picker).not.toBeVisible();
  const after = await state(),
    copy = after.items.find((item) => item.name === "Separate sleeve");
  expect(copy.part_number).not.toBe("SLV44");
  expect(after.libraryLinks).toHaveLength(1);
  expect(after.selections).toMatchObject([
    { product_id: original.productId, requirements: { "sleeve-id": 10 } },
  ]);
});
