import { test, expect } from "@playwright/test";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const choice = (root, name) => root.getByRole("radio", { name, exact: true });
const firstUrl = "https://www.dropbox.com/scl/fi/first/controller.zip?dl=0";
const releaseUrl =
  "https://www.dropbox.com/scl/fi/token/controller.zip?rlkey=shared&dl=0";
const downloadUrl = releaseUrl.replace("dl=0", "dl=1");

async function removeSource(page, files, name, cancelFirst = false) {
  const edit = page.getByRole("dialog", { name: "Edit file or link" });
  const confirmation = page.getByRole("dialog", {
    name: "Delete software source?",
  });
  const open = button(files, "Edit " + name);
  await open.click();
  await button(edit, "Delete").click();
  await expect(confirmation).toContainText(name);
  if (cancelFirst) {
    await button(confirmation, "Cancel").click();
    await expect(confirmation).toBeHidden();
    await expect(edit).toBeVisible();
    await button(edit, "Cancel").click();
    await page.reload();
    await open.click();
    await button(edit, "Delete").click();
  }
  await button(confirmation, "Delete").click();
  await expect(confirmation).toBeHidden();
  await expect(edit).toBeHidden();
  await expect(open).toHaveCount(0);
}

test("Code files edit in place and preserve the uploaded source unless replaced", async ({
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
  const project = crypto.randomUUID(),
    base = "/api/project-engine/projects/" + project;
  async function create(path, expectedRevision, data) {
    const response = await context.request.post(base + path, {
      headers: { origin },
      data: { operationId: crypto.randomUUID(), expectedRevision, ...data },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  }
  const created = await create("", null, { name: "Source editing" });
  const part = await create("/items", created.revision, {
    details: {
      name: "Firmware",
      kind: "code",
      fields: {
        code: {
          target: "Controller",
          sources: [
            {
              name: "Archive",
              role: "Source",
              url: firstUrl,
            },
          ],
        },
      },
    },
  });
  const saved = async () =>
    (await (await context.request.get(base + "/state")).json()).items[0].fields
      .code;
  await page.goto(
    "/project.html?" +
      new URLSearchParams({
        project,
        item: part.itemId,
        occurrence: part.occurrenceId,
      }),
  );
  const files = page.locator('[data-section="code-files"]');
  const edit = page.getByRole("dialog", { name: "Edit file or link" });
  const save = async () => {
    await button(edit, "Save changes").click();
    await expect(edit).toBeHidden();
  };
  await button(files, "Edit Archive").click();
  await expect(edit.getByLabel("Dropbox link", { exact: true })).toHaveValue(
    firstUrl,
  );
  await edit.getByLabel("Name", { exact: true }).fill("Release");
  await edit.getByLabel("Role", { exact: true }).selectOption("Build output");
  await edit.getByLabel("Dropbox link", { exact: true }).fill(releaseUrl);
  await save();
  await expect(
    files.getByRole("link", { name: "Download Release" }),
  ).toHaveAttribute("href", downloadUrl);
  await button(files, "Add file or link").click();
  const upload = page.getByRole("dialog", { name: "Add file or link" });
  const file = (name, body) => ({
    name,
    mimeType: "text/plain",
    buffer: Buffer.from(body),
  });
  await choice(upload, "Upload file").check();
  await upload
    .getByLabel("File", { exact: true })
    .setInputFiles(file("main.c", "int main() {}"));
  await button(upload, "Add source").click();
  await expect(upload).toBeHidden();
  const original = (await saved()).sources[1].fileId;
  await button(files, "Edit main.c").click();
  await edit.getByLabel("Name", { exact: true }).fill("Controller code");
  await save();
  await expect
    .poll(async () => (await saved()).sources[1])
    .toEqual({ name: "Controller code", role: "Source", fileId: original });
  await button(files, "Edit Controller code").click();
  await edit
    .getByLabel("Replace file", { exact: true })
    .setInputFiles(file("main2.c", "int main() { return 0; }"));
  await save();
  await page.reload();
  const result = await saved();
  expect(result.target).toBe("Controller");
  expect(result.sources).toEqual([
    {
      name: "Release",
      role: "Build output",
      url: releaseUrl,
    },
    { name: "Controller code", role: "Source", fileId: expect.any(String) },
  ]);
  expect(result.sources[1].fileId).not.toBe(original);
  await removeSource(page, files, "Release", true);
  await page.reload();
  expect(await saved()).toEqual({
    target: "Controller",
    sources: [result.sources[1]],
  });
  await button(page, "Done editing").click();
  await expect(button(files, "Edit Controller code")).toBeHidden();
  await button(files, "View Controller code").click();
  await expect(
    page.getByRole("dialog", { name: "Controller code" }).locator("pre"),
  ).toContainText("return 0");
  await button(
    page.getByRole("dialog", { name: "Controller code" }),
    "Close",
  ).click();
  await button(page, "Edit page").click();
  await removeSource(page, files, "Controller code");
  await page.reload();
  await expect(files).toContainText("No software files");
  expect(await saved()).toEqual({ target: "Controller" });
});

test("Software shortcuts share CAD Dropbox settings and save editable file and folder paths", async ({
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
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "platform", { get: () => "Win32" }),
  );
  const project = crypto.randomUUID(),
    base = "/api/project-engine/projects/" + project;
  const write = async (path, revision, data) => {
    const response = await context.request.post(base + path, {
      headers: { origin },
      data: {
        ...data,
        operationId: crypto.randomUUID(),
        expectedRevision: revision,
      },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  const created = await write("", null, { name: "Software shortcut test" });
  const part = await write("/items", created.revision, {
    details: { name: "Controller", kind: "code" },
  });
  await page.goto(
    "/project.html?" +
      new URLSearchParams({
        project,
        item: part.itemId,
        occurrence: part.occurrenceId,
      }),
  );
  const files = page.locator('[data-section="code-files"]');
  const dialog = page.getByRole("dialog");
  const add = async () => button(files, "Add file or link").click();
  const save = async (label = "Add source") => {
    await button(dialog, label).click();
    await expect(dialog).toBeHidden();
  };
  const local = dialog.getByLabel("Local path", { exact: true });
  const dropbox = dialog.getByLabel("Dropbox link", { exact: true });
  const upload = dialog.getByLabel("File", { exact: true });
  await add();
  await expect(choice(dialog, "Upload file")).toBeChecked();
  await expect(dropbox).toBeHidden();
  await expect(local).toBeHidden();
  await expect(upload).toBeVisible();
  await expect(button(dialog, "Delete")).toHaveCount(0);
  await choice(dialog, "Dropbox download").check();
  await dropbox.fill(releaseUrl);
  await expect(local).toBeHidden();
  await expect(upload).toBeHidden();
  await choice(dialog, "Internal shortcut").check();
  await expect(choice(dialog, "Dropbox download")).not.toBeChecked();
  await expect(dropbox).toBeHidden();
  await expect(upload).toBeHidden();
  await expect(
    dialog.getByRole("link", { name: "Choose file", exact: true }),
  ).toHaveAttribute("href", "buildingschmidt://pick/software");
  await expect(
    dialog.getByRole("link", { name: "Windows setup", exact: true }),
  ).toHaveAttribute("href", "/website-settings.html#dropbox");
  await local.fill("C:\\Dropbox\\Controller.sln");
  await button(dialog, "Add source").click();
  await expect(dialog).toContainText("relative to your Dropbox folder");
  await local.fill("Software\\Controller.sln");
  await save();
  const row = files.getByRole("row").filter({ hasText: "Controller.sln" });
  await expect(
    row.getByRole("link", { name: "Open locally", exact: true }),
  ).toHaveAttribute(
    "href",
    "buildingschmidt://software-open/" +
      Buffer.from("Software/Controller.sln").toString("base64url"),
  );
  await expect(row.getByRole("link", { name: /^Download/ })).toHaveCount(0);
  await add();
  await choice(dialog, "Internal shortcut").check();
  await dialog.getByLabel("Local item", { exact: true }).selectOption("folder");
  await expect(
    dialog.getByRole("link", { name: "Choose folder", exact: true }),
  ).toHaveAttribute("href", "buildingschmidt://pick/folder");
  await dialog.getByLabel("Name", { exact: true }).fill("IDE workspace");
  await local.fill("Software/Controller");
  await save();
  const folder = files.getByRole("row").filter({ hasText: "IDE workspace" });
  await expect(
    folder.getByRole("link", { name: "Open locally", exact: true }),
  ).toHaveAttribute(
    "href",
    "buildingschmidt://folder/" +
      Buffer.from("Software/Controller").toString("base64url"),
  );
  await button(row, "Edit Controller.sln").click();
  await local.fill("Software/main.cpp");
  await save("Save changes");
  await page.reload();
  await expect(
    row.getByRole("link", { name: "Open in editor", exact: true }),
  ).toHaveAttribute(
    "href",
    "buildingschmidt://software-edit/" +
      Buffer.from("Software/main.cpp").toString("base64url"),
  );
  await add();
  await expect(choice(dialog, "Upload file")).toBeChecked();
  await choice(dialog, "Internal shortcut").check();
  await local.fill("Software/do-not-save.cpp");
  await choice(dialog, "Dropbox download").check();
  await expect(local).toBeHidden();
  await dialog.getByLabel("Name", { exact: true }).fill("Source download");
  await dropbox.fill(
    "https://www.dropbox.com.example.com/scl/fi/token/controller.zip",
  );
  await button(dialog, "Add source").click();
  await expect(dialog.getByRole("alert")).toContainText(/Dropbox/i);
  await dropbox.fill(releaseUrl);
  await save();
  await page.reload();
  await expect(
    files.getByRole("link", { name: "Download Source download", exact: true }),
  ).toHaveAttribute("href", downloadUrl);
  await button(page, "Done editing").click();
  const state = await (await context.request.get(base + "/state")).json();
  expect(state.files).toHaveLength(0);
  expect(state.items[0].fields.code.sources).toEqual([
    {
      name: "Controller.sln",
      role: "Source",
      localPath: "Software/main.cpp",
      kind: "file",
    },
    {
      name: "IDE workspace",
      role: "Source",
      localPath: "Software/Controller",
      kind: "folder",
    },
    { name: "Source download", role: "Source", url: releaseUrl },
  ]);
  await button(page, "Edit page").click();
  await removeSource(page, files, "IDE workspace");
  await page.reload();
  const remaining = await (await context.request.get(base + "/state")).json();
  expect(remaining.items[0].fields.code.sources).toEqual([
    state.items[0].fields.code.sources[0],
    state.items[0].fields.code.sources[2],
  ]);
});
