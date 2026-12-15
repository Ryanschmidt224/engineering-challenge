import { test, expect } from "@playwright/test";

const origin = "http://127.0.0.1:4173";
const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

test("BOM loads optional thumbnails and browses main originals in row order", async ({
  page,
  context,
  request,
}) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const at = cookie.indexOf("=");
  await context.addCookies([
    {
      name: cookie.slice(0, at),
      value: cookie.slice(at + 1),
      url: origin,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  const project = crypto.randomUUID(),
    base = "/api/project-engine/projects/" + project;
  let revision = null;
  const write = async (path, data) => {
    const response = await context.request.post(base + path, {
      headers: { origin },
      data: {
        operationId: crypto.randomUUID(),
        expectedRevision: revision,
        ...data,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    const result = await response.json();
    revision = result.revision;
    return result;
  };
  const upload = async (name) => {
    const { fileId } = await write("/files/prepare", {
      name,
      content_type: "image/png",
    });
    const response = await context.request.put(
      base + "/files/" + fileId + "/bytes",
      {
        headers: {
          origin,
          "x-operation-id": crypto.randomUUID(),
          "x-project-revision": revision,
        },
        data: pixel,
      },
    );
    expect(response.ok(), await response.text()).toBe(true);
    await write("/files/" + fileId + "/admit", { role: "support" });
    return fileId;
  };
  await write("", { name: "Photo fixture" });
  const drive = await write("/items", { details: { name: "Drive shaft" } });
  await write("/items", { details: { name: "Spacer" } });
  const bearing = await write("/items", { details: { name: "Bearing" } });
  const front = await upload("front.png"),
    rear = await upload("rear.png"),
    outer = await upload("outer.png");
  await write("/media", { itemId: drive.itemId, fileIds: [front, rear] });
  await write("/media", {
    itemId: bearing.itemId,
    role: "picture",
    fileId: outer,
  });

  const requests = [];
  page.on("request", (r) => {
    if (r.url().includes(base + "/files/")) requests.push(r.url());
  });
  await page.goto("/project.html?project=" + project + "&view=bom");
  const table = page.getByRole("table", {
    name: "Bill of materials",
    exact: true,
  });
  await expect(table).toContainText("Drive shaft");
  await expect(table.locator("img")).toHaveCount(0);
  expect(requests).toEqual([]);
  await page.getByRole("button", { name: "Show photos", exact: true }).click();
  const images = table.locator("img");
  const original = (id) => origin + base + "/files/" + id + "?inline=1";
  await expect(images).toHaveCount(2);
  await expect(images.first()).toHaveJSProperty("naturalWidth", 1);
  await expect(images.last()).toHaveJSProperty("naturalWidth", 1);
  expect(requests.sort()).toEqual(
    [original(front) + "&size=thumb", original(outer) + "&size=thumb"].sort(),
  );
  await expect(
    table.getByRole("row").filter({ hasText: "Spacer" }).getByRole("img"),
  ).toHaveCount(0);
  await images.last().click();
  const dialog = page.getByRole("dialog", { name: "Full-screen photo" });
  await expect(dialog.locator("img")).toHaveAttribute("src", original(outer));
  await dialog.press("ArrowRight");
  await expect(dialog.locator("img")).toHaveAttribute("src", original(front));
  await expect(
    dialog.getByRole("link", { name: "Download original" }),
  ).toHaveAttribute("href", original(front));
  await dialog.getByRole("button", { name: "Previous photo" }).click();
  await expect(dialog.locator("img")).toHaveAttribute("src", original(outer));
  await dialog.press("Escape");
  await page.getByRole("button", { name: "Hide photos", exact: true }).click();
  await expect(images).toHaveCount(0);
  await expect(table).toContainText("Spacer");
  expect(requests.some((url) => url.includes(rear))).toBe(false);
});
