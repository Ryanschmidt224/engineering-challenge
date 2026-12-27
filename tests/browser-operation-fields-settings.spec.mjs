import { expect, test } from "@playwright/test";

const panel = (page) => page.locator("#operation-fields");
const button = (area, name) => area.getByRole("button", { name, exact: true });
const field = (area, name) => area.getByLabel(name, { exact: true });
const setup = async (page, context, request, baseURL) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const at = cookie.indexOf("=");
  await context.addCookies([
    {
      name: cookie.slice(0, at),
      value: cookie.slice(at + 1),
      url: baseURL,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  await page.goto("/website-settings.html#operation-fields");
  const editor = panel(page);
  await expect(field(editor, "Operation")).toHaveValue("Order material");
  return editor;
};
const read = async (context) =>
  (await context.request.get("/api/project-engine/settings")).json();
const save = async (editor) => {
  await button(editor, "Save fields").click();
  await expect(editor.getByRole("status")).toHaveText("Fields saved.");
};

test("per-operation fields keep defaults, order and PO visibility independent of owner edits", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  const editor = await setup(page, context, request, baseURL);
  const rows = editor.getByRole("group");
  await expect(field(rows.first(), "Field name")).toHaveValue("Material type");
  await field(page, "Default project owner").selectOption({ label: "Wes" });
  await field(rows.first(), "Default value").fill("Aluminum");
  await expect(rows).toHaveCount(6);
  await expect(field(rows.nth(2), "Field name")).toHaveValue("Quantity");
  await expect(field(rows.nth(4), "Field name")).toHaveValue(
    "Material Certs Required?",
  );
  await field(rows.nth(2), "Default value").fill("10");
  await field(rows.nth(4), "Default value").selectOption("yes");
  await field(editor, "Operation").selectOption("Anodize");
  await field(rows.first(), "Dropdown choices").fill(
    "Type I\nType II\nType III\nCustom",
  );
  await field(rows.first(), "Default value").selectOption("Type III");
  await button(editor, "Add field").click();
  await field(rows.last(), "Field name").fill("Shop notes");
  await expect(field(rows.last(), "Share on PO")).not.toBeChecked();
  await field(rows.last(), "Required").check();
  await button(rows.last(), "Move up").click();
  await expect(field(rows.nth(7), "Field name")).toHaveValue("Shop notes");
  await button(rows.last(), "Remove").click();
  await save(editor);
  const data = await read(context);
  expect(data.defaultOwner).toBe("Ryan");
  const [material, anodize] = data.operationFields;
  expect(material.fields[0].defaultValue).toBe("Aluminum");
  expect(material.fields[2].defaultValue).toBe("10");
  expect(material.fields[4].defaultValue).toBe("yes");
  expect(anodize.fields.at(-1)).toMatchObject({
    label: "Shop notes",
    required: true,
    share: false,
  });
  expect(anodize.fields[0].options.at(-1)).toBe("Custom");
  await button(page, "Save settings").click();
  await expect(page.locator("[data-notice]")).toHaveText(
    "Website settings saved.",
  );
  const latest = await read(context);
  expect(latest.defaultOwner).toBe("Wes");
  expect(latest.operationFields).toEqual(data.operationFields);
  await page.reload();
  await field(editor, "Operation").selectOption("Anodize");
  await expect(field(rows.first(), "Default value")).toHaveValue("Type III");
  await expect(field(rows.last(), "Required")).toBeChecked();
  await editor.screenshot({ path: info.outputPath("fields.png") });
  await button(editor, "Restore defaults").click();
  await save(editor);
  await expect(field(rows.first(), "Default value")).toHaveValue("");
});
test("custom operation fields at phone width validate choices and preserve another editor’s work", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const editor = await setup(page, context, request, baseURL);
  const row = editor.getByRole("group").first();
  const other = await context.newPage();
  await other.goto("/website-settings.html#operation-fields");
  await expect(field(panel(other), "Operation")).toHaveValue("Order material");
  await button(editor, "Custom operation").click();
  await field(editor, "New operation name").fill("Black oxide");
  await button(editor, "Add operation name").click();
  await button(editor, "Add field").click();
  await field(row, "Field name").fill("Finish");
  await field(row, "Field type").selectOption("dropdown");
  await button(editor, "Save fields").click();
  await expect(editor.getByRole("status")).toContainText("option");
  await field(row, "Dropdown choices").fill("Gloss\nMatte");
  await field(row, "Default value").selectOption("Matte");
  await field(row, "Share on PO").check();
  await button(editor, "Add field").click();
  const last = editor.getByRole("group").last();
  await field(last, "Field name").fill("Print");
  await field(last, "Field type").selectOption("document");
  await save(editor);
  await editor.screenshot({ path: info.outputPath("fields-phone.png") });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  const stale = panel(other);
  await field(stale.getByRole("group").first(), "Default value").fill(
    "Local value",
  );
  await button(stale, "Save fields").click();
  await expect(button(stale, "Reload fields")).toBeVisible();
  await expect(
    field(stale.getByRole("group").first(), "Default value"),
  ).toHaveValue("Local value");
  await button(stale, "Reload fields").click();
  await button(other.getByRole("dialog"), "Reload fields").click();
  await field(stale, "Operation").selectOption("Black oxide");
  await expect(
    field(stale.getByRole("group").first(), "Default value"),
  ).toHaveValue("Matte");
  await other.close();
  await button(editor, "Remove fields").click();
  await save(editor);
  expect(
    (await read(context)).operationFields.map((item) => item.title),
  ).not.toContain("Black oxide");
});
