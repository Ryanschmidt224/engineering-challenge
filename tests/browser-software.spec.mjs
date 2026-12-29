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
  for (const [app, label, suffix, signature] of [
    ["labelingschmidt", "Download HTML", ".html", "3c21646f"],
    ["labelingschmidt", "Download MSI", ".msi", "d0cf11e0"],
    ["snippingschmidt", "Download MSI", ".msi", "d0cf11e0"],
    ["snippingschmidt", "Portable ZIP", ".zip", "504b0304"],
  ]) {
    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      page
        .locator("#" + app)
        .getByRole("link", { name: label })
        .click(),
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
  await field.click();
  await field.fill("BIN-023");
  await expect(editor.locator("#name")).toHaveValue("BIN-023");
  await field.press("Enter");
  await field.click();
  await field.press("End");
  await field.pressSequentially("X");
  await expect(field).toHaveValue("BIN-023X");
  await field.press("Escape");
  await expect(field).toHaveValue("BIN-023");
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
  expect(image.suggestedFilename()).toBe("BIN-023.png");
  const bytes = await readFile(await image.path());
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1170, 600]);
  expect(errors).toEqual([]);
});

test("LabelingSchmidt remembers an export folder and keeps existing files", async ({
  page,
}) => {
  // Only the OS picker is stubbed. The browser supplies genuine directory
  // handles, permission checks, IndexedDB and file writes in an isolated origin.
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle("Labels", {
        create: true,
      });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  async function exportPng() {
    await button("Export for BarTender").click();
    await button("Image (.png)").click();
  }
  await page.goto("/assets/software/labeling-schmidt.html");
  await exportPng();
  await button("Choose folder").click();
  await expect(page.getByText("Labels", { exact: true })).toBeVisible();
  await button("Save PNG").click();
  await expect(page.locator("dialog")).not.toBeVisible();
  await page.reload();
  await exportPng();
  await expect(page.getByText("Labels", { exact: true })).toBeVisible();
  await button("Save PNG").click();
  await expect(page.locator("dialog")).not.toBeVisible();
  const copies = await page.evaluate(async () => {
    const dir = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle("Labels");
    const saved = [];
    for await (const file of dir.values()) {
      saved.push([file.name, (await file.getFile()).size]);
    }
    return saved;
  });
  expect(copies).toHaveLength(2);
  expect(copies.every(([, size]) => size > 1000)).toBe(true);
  expect(copies.some(([name]) => name.endsWith(" (1).png"))).toBe(true);
  await exportPng();
  await button("Reset folder").click();
  await expect(button("Download PNG")).toBeEnabled();
  await page.reload();
  await exportPng();
  await expect(button("Choose folder")).toBeEnabled();
});
