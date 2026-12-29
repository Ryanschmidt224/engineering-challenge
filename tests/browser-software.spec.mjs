import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("Software opens a local label editor and offers real application downloads", async ({
  page,
  context,
}, testInfo) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/software.html");
  await expect(
    page.getByRole("link", { name: "Software", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await page.screenshot({ path: testInfo.outputPath("software.png") });
  for (const [label, suffix, signature] of [
    ["Download HTML", ".html", "3c21646f"],
    ["Download MSI", ".msi", "d0cf11e0"],
    ["Portable ZIP", ".zip", "504b0304"],
  ]) {
    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: label }).click(),
    ]);
    expect(dl.suggestedFilename().endsWith(suffix)).toBe(true);
    const data = await readFile(await dl.path());
    expect(data.subarray(0, 4).toString("hex")).toBe(signature);
    if (suffix === ".html") expect(data.toString()).toContain("<script>");
  }
  const [editor] = await Promise.all([
    context.waitForEvent("page"),
    page.getByRole("link", { name: "Open editor" }).click(),
  ]);
  editor.on("pageerror", (e) => errors.push(e.message));
  await expect(editor).toHaveTitle(/LabelingSchmidt/);
  const field = editor.getByRole("textbox", { name: "Label line 1" });
  await field.fill("BIN-023");
  await editor.reload();
  await expect(field).toHaveValue("BIN-023");
  await editor.getByRole("button", { name: "Export for BarTender" }).click();
  await expect(
    editor.getByRole("button", { name: "Choose .btw template" }),
  ).toBeVisible();
  await editor.getByRole("button", { name: "Image (.png)" }).click();
  const [image] = await Promise.all([
    editor.waitForEvent("download"),
    editor.getByRole("button", { name: "Download PNG" }).click(),
  ]);
  const bytes = await readFile(await image.path());
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1170, 600]);
  expect(errors).toEqual([]);
});
