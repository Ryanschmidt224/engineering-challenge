import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const library = "/api/project-engine/library";
const app = "LabelingSchmidt";
const archive = Buffer.from(
  "UEsDBBQAAAAAAG5nlF0xqnThDQAAAA0AAAAGAAAAbWFpbi5jdm9pZCBtYWluKCl7fVBLAQIUAxQAAAAAAG5nlF0xqnThDQAAAA0AAAAGAAAAAAAAAAAAAACAAQAAAABtYWluLmNQSwUGAAAAAAEAAQA0AAAAMQAAAAAA",
  "base64",
);
const binary = (version, name = app) => ({
  name: name + "_" + version + "_Source.zip",
  mimeType: "application/zip",
  buffer: archive,
});

async function setup({ page, request, context, baseURL }, product = app) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1&simple=1")
  ).json();
  const [cookieName, value] = cookie.split("=");
  await context.addCookies([
    {
      name: cookieName,
      value,
      url: baseURL,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  let version = "1.00";
  let name = product;
  // Use a tiny deterministic archive instead of distributing a private master
  // in the repository. All auth, upload, storage and download APIs are real.
  const digest = createHash("sha256").update(archive).digest("hex");
  await page.route("**/software.html", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      new RegExp('<div [^>]*data-master-for="' + product + '"[^>]*>'),
      (tag) =>
        tag
          .replace(
            'data-master-for="' + product + '"',
            'data-master-for="' + name + '"',
          )
          .replace(/data-version="[^"]+"/, 'data-version="' + version + '"')
          .replace(/data-sha256="[^"]+"/, 'data-sha256="' + digest + '"'),
    );
    await route.fulfill({ response, body });
  });
  const api = context.request;
  const box = page.locator('[data-master-for][data-sha256="' + digest + '"]');
  const save = box.getByRole("button", { name: "Save private master" });
  const download = box.getByRole("link", { name: "Download master" });
  async function pick(file = binary(version, name)) {
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      save.click(),
    ]);
    await chooser.setFiles(file);
  }
  async function create(details, confirmDuplicateName = false) {
    const result = await api.post(library, {
      headers: { origin: baseURL },
      data: {
        operationId: crypto.randomUUID(),
        expectedRevision: null,
        details,
        confirmDuplicateName,
      },
    });
    expect(result.ok(), await result.text()).toBeTruthy();
    return result.json();
  }
  return {
    api,
    box,
    download,
    save,
    pick,
    create,
    open: async (v = version, releaseName = product) => {
      version = v;
      name = releaseName;
      await page.goto("/software.html");
    },
    items: async () => (await (await api.get(library)).json()).items,
  };
}

test("An exact source ZIP creates one private software draft and never publishes or approves it", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await setup({ page, request, context, baseURL });
  await f.open();
  await f.pick({ ...binary("1.00"), name: "Wrong.zip" });
  await expect(f.box).toContainText("Choose LabelingSchmidt_1.00_Source.zip");
  await f.pick({
    ...binary("1.00"),
    buffer: Buffer.from("incorrect contents"),
  });
  await expect(f.box).toContainText("does not match");
  expect(await f.items()).toHaveLength(0);
  await f.pick();
  await expect(f.download).toBeVisible();
  await expect(f.save).toHaveCount(0);
  const [row] = await f.items();
  expect(row).toMatchObject({ name: app, kind: "code", revision_level: 1 });
  expect(row.release).toBeUndefined();
  const url = await f.download.getAttribute("href");
  expect((await request.get(url)).status()).toBe(401);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    f.download.click(),
  ]);
  expect(download.suggestedFilename()).toBe(binary("1.00").name);
  expect(await readFile(await download.path())).toEqual(archive);
  await page.reload();
  await expect(f.download).toHaveAttribute("href", url);
  await expect(f.box.getByRole("link", { name: /Draft A/ })).toHaveAttribute(
    "href",
    "/project.html?partId=" + row.partId + "&from=parts",
  );
  expect(await f.items()).toHaveLength(1);
  await context.clearCookies();
  await page.reload();
  await expect(f.box).toBeHidden();
  await expect(f.download).toHaveCount(0);
});

test("A new master replaces only the previous source and leaves issued revisions alone", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await setup({ page, request, context, baseURL });
  const extra = {
    name: "Setup notes",
    role: "Documentation",
    kind: "file",
    localPath: "Software/Notes.txt",
  };
  const part = await f.create({
    name: app,
    kind: "code",
    fields: { code: { target: "Desktop" } },
  });
  const project = "/api/project-engine/projects/" + part.projectId;
  const state = async () => (await f.api.get(project + "/state")).json();
  await f.open();
  await f.pick();
  await expect(f.download).toBeVisible();
  const first = await state();
  const previous = await f.download.getAttribute("href");
  const path = project + "/items/" + part.itemId + "/releases";
  const result = await f.api.post(path, {
    headers: { origin: baseURL },
    data: {
      operationId: crypto.randomUUID(),
      expectedRevision: first.project.revision,
      occurrenceId: part.occurrenceId,
      whatChanged: "First master",
      whyChanged: "Fixture release",
      fileIds: [],
    },
  });
  expect(result.ok(), await result.text()).toBeTruthy();
  const edited = await f.api.patch(project + "/items/" + part.itemId, {
    headers: { origin: baseURL },
    data: {
      operationId: crypto.randomUUID(),
      expectedRevision: (await result.json()).revision,
      occurrenceId: part.occurrenceId,
      details: {
        name: app,
        kind: "code",
        part_number: first.items[0].part_number,
        fields: {
          code: {
            target: "Desktop",
            sources: [extra, ...first.items[0].fields.code.sources],
          },
        },
      },
    },
  });
  expect(edited.ok(), await edited.text()).toBeTruthy();
  await f.open("1.01");
  await expect(f.save).toBeVisible();
  await expect(f.download).toHaveCount(0);
  await f.pick();
  await expect(f.download).toBeVisible();
  await expect(f.download).not.toHaveAttribute("href", previous);
  expect((await f.api.get(previous)).ok()).toBe(true);
  const current = await state();
  expect(current.items).toHaveLength(1);
  expect(current.items[0].fields.code).toEqual({
    target: "Desktop",
    sources: [
      extra,
      { name: binary("1.01").name, role: "Source", fileId: expect.any(String) },
    ],
  });
  expect(current.items[0].revision_level).toBe(2);
  expect((await (await f.api.get(path)).json()).releases).toHaveLength(1);
  await f.open("1.00");
  await expect(f.box).toContainText("Check the existing master");
  await expect(f.save).toHaveCount(0);
});

test("Simple Snip keeps the existing software part and replaces its earlier master across renames", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await setup({ page, request, context, baseURL }, "SimpleSnip");
  await f.open("1.50", "SnippingSchmidt");
  await f.pick();
  await expect(f.download).toBeVisible();
  const [original] = await f.items();
  expect(original.name).toBe("SnippingSchmidt");
  const previous = await f.download.getAttribute("href");
  await f.open("1.56");
  await f.pick();
  await expect(f.download).toHaveAttribute(
    "download",
    "SimpleSnip_1.56_Source.zip",
  );
  await page.reload();
  await expect(f.download).toBeVisible();
  expect((await f.api.get(previous)).ok()).toBe(true);
  const rows = await f.items();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    partId: original.partId,
    name: original.name,
    revision_level: original.revision_level,
  });
  const response = await f.api.get(
    "/api/project-engine/projects/" + original.projectId + "/state",
  );
  const state = await response.json();
  expect(state.items[0].fields.code.sources).toEqual([
    {
      name: "SimpleSnip_1.56_Source.zip",
      role: "Source",
      fileId: expect.any(String),
    },
  ]);

  await f.create({ name: "SchmidtSnippinGoodTime", kind: "code" });
  await f.open();
  await expect(f.box).toContainText("Check the matching item");
  await expect(f.download).toHaveCount(0);
  await expect(f.save).toHaveCount(0);
});

test("A first Simple Snip master uses the display name and a versioned SimpleSnip file", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await setup({ page, request, context, baseURL }, "SimpleSnip");
  await f.open("1.56");
  await f.pick();
  await expect(f.download).toHaveAttribute(
    "download",
    "SimpleSnip_1.56_Source.zip",
  );
  expect((await f.items()).map((row) => row.name)).toEqual(["Simple Snip"]);
  await f.create({ name: "SimpleSnip", kind: "part" }, true);
  await f.open();
  await expect(f.box).toContainText("Check the matching item");
  await expect(f.save).toHaveCount(0);
});

test("Conflicting record names never attach a master to an unrelated item", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await setup({ page, request, context, baseURL });
  await f.create({ name: app, kind: "part" });
  await f.open();
  await expect(f.box).toContainText("Check the matching item");
  await expect(f.save).toHaveCount(0);
  await f.create({ name: app, kind: "code" }, true);
  await f.open();
  await expect(f.box).toContainText("Check the matching item");
  await expect(f.save).toHaveCount(0);
  await expect(
    page.locator('[data-master-for="SimpleSnip"] button'),
  ).toBeVisible();
  expect(await f.items()).toHaveLength(2);
});

test("Retry after losing a save response keeps one software item and one uploaded ZIP", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const f = await setup({ page, request, context, baseURL });
  await f.open();
  await expect(f.save).toBeVisible();
  // The Worker commits both operations before the browser loses each reply.
  const lose = async (route) => {
    const response = await route.fetch();
    expect(response.ok()).toBeTruthy();
    await route.abort("failed");
  };
  await page.route("**" + library, lose, { times: 1 });
  await f.pick();
  await expect(f.box).toContainText("Save unconfirmed");
  await page.route("**/files/*/admit", lose, { times: 1 });
  await f.pick();
  await expect(f.box).toContainText("Save unconfirmed");
  await f.pick();
  await expect(f.download).toBeVisible();
  const items = await f.items();
  expect(items).toHaveLength(1);
  const state = await (
    await f.api.get(
      "/api/project-engine/projects/" + items[0].projectId + "/state",
    )
  ).json();
  expect(state.items[0].fields.code.sources).toHaveLength(1);
  expect(state.files).toHaveLength(1);
});
