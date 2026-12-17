import { test, expect } from "@playwright/test";

const button = (root, name) => root.getByRole("button", { name, exact: true });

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
              name: "Repository",
              role: "Source",
              url: "https://example.com/first",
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
  await button(files, "Edit Repository").click();
  await expect(edit.getByLabel("Link", { exact: true })).toHaveValue(
    "https://example.com/first",
  );
  await edit.getByLabel("Name", { exact: true }).fill("Release");
  await edit.getByLabel("Role", { exact: true }).selectOption("Build output");
  await edit
    .getByLabel("Link", { exact: true })
    .fill("https://example.com/release");
  await save();
  await expect(
    files.getByRole("link", { name: "Open Release" }),
  ).toHaveAttribute("href", "https://example.com/release");
  await button(files, "Add file or link").click();
  const upload = page.getByRole("dialog", { name: "Add file or link" });
  const file = (name, body) => ({
    name,
    mimeType: "text/plain",
    buffer: Buffer.from(body),
  });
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
      url: "https://example.com/release",
    },
    { name: "Controller code", role: "Source", fileId: expect.any(String) },
  ]);
  expect(result.sources[1].fileId).not.toBe(original);
  await button(page, "Done editing").click();
  await expect(button(files, "Edit Release")).toBeHidden();
  await button(files, "View Controller code").click();
  await expect(
    page.getByRole("dialog", { name: "Controller code" }).locator("pre"),
  ).toContainText("return 0");
});
