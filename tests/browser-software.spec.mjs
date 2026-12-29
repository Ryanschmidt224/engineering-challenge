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

test("Print sends only the label to the system dialog and keeps the two save shortcuts distinct", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.print = () => {
      window.printOpened = true;
    };
  });
  await page.goto("/assets/software/labeling-schmidt.html");
  const line = page.getByRole("textbox", { name: "Label line 1" });
  await line.fill("BIN-41");
  await line.press("Control+p");
  await expect(page.locator("#proof canvas")).toHaveAttribute("width", "1170");
  await expect(page.locator("#proof canvas")).toHaveAttribute("height", "600");
  await page.locator("#system-print").click();
  expect(await page.evaluate(() => window.printOpened)).toBe(true);
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("header")).toBeHidden();
  await expect(page.locator("main")).toBeHidden();
  await expect(page.locator("#print-sheet")).toBeVisible();
  expect(
    await page
      .locator("#print-sheet")
      .evaluate((el) => [el.style.width, el.style.height]),
  ).toEqual(["3.9in", "2in"]);
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await page.emulateMedia({ media: "screen" });
  await expect(page.locator("#print-sheet")).toHaveCount(0);
  await line.press("Control+s");
  await expect(
    page.getByRole("button", { name: "Choose .btw template" }),
  ).toBeVisible();
  const [project] = await Promise.all([
    page.waitForEvent("download"),
    page.keyboard.press("Control+Shift+s"),
  ]);
  expect(project.suggestedFilename()).toBe("BIN-41.label.json");
  expect(
    JSON.parse(await readFile(await project.path(), "utf8")).items[0].text,
  ).toBe("BIN-41");
});

test("GX430t preview requires a printer choice and uses the padded 300 dpi raster", async ({
  page,
}) => {
  // Intercept the desktop origin in Chromium. No job reaches a real spooler.
  const file = await readFile("software/LabelingSchmidt.html", "utf8");
  await page.route("https://labelingschmidt.example/**", (route) =>
    route.fulfill({ contentType: "text/html", body: file }),
  );
  await page.addInitScript(() => {
    const bridge = new EventTarget();
    (window.chrome ??= {}).webview = bridge;
    window.jobs = [];
    bridge.postMessage = (message) => {
      const [type, id, op, ...fields] = message.split("\n");
      if (op === "print") window.jobs.push(fields);
      const reply =
        op === "list"
          ? { status: "listed", printers: ["GX430t A", "GX430t B"] }
          : { status: "queued", job: 12 };
      bridge.dispatchEvent(
        new MessageEvent("message", { data: { type, id, ...reply } }),
      );
    };
  });
  await page.goto("https://labelingschmidt.example/LabelingSchmidt.html");
  await expect(page.locator("textarea.ink").first()).toBeVisible();
  await page.locator("#print").click();
  const print = page.locator("#send-print");
  await expect(print).toBeDisabled();
  await page.locator("#zebra").selectOption("GX430t B");
  await expect(page.locator("#copies")).toHaveValue("1");
  await page.locator("#copies").fill("0");
  await expect(print).toBeDisabled();
  await page.locator("#copies").fill("2");
  await print.click();
  await expect(page.locator("#toast")).toContainText("Queued 2 labels");
  const jobs = await page.evaluate(() => window.jobs);
  expect(jobs).toHaveLength(1);
  const [target, w, h, n, hex] = jobs[0];
  expect([target, w, h, n]).toEqual(["GX430t%20B", "1170", "600", "2"]);
  const bytes = Buffer.from(hex, "hex");
  expect(bytes.length).toBe(147 * 600);
  expect(bytes.some((b) => b !== 0)).toBe(true);
  // A partial last byte must not draw on the adjacent six columns.
  expect(bytes.every((b, i) => i % 147 !== 146 || (b & 63) === 0)).toBe(true);
  await page.locator("#print").click();
  await expect(page.locator("#zebra")).toHaveValue("GX430t B");
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => window.jobs.length)).toBe(1);
});
