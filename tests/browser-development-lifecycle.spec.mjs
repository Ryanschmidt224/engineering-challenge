import { expect, test } from "@playwright/test";
test("retire a development after archive and restore, then reserve one number deliberately", async ({
  page,
  request,
  baseURL,
  context,
}, info) => {
  test.setTimeout(75000);
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const button = (host, name) =>
    host.getByRole("button", { name, exact: true });
  const click = (name) => button(page, name).click({ timeout: 7000 });
  const dlg = page.getByRole("dialog");
  const hit = (name) => button(dlg, name).click({ timeout: 7000 });
  const goto = () => page.goto("/items.html?view=development");
  await goto();
  await page.getByRole("button", { name: /^Switch collection,/ }).click();
  await click("New development");
  await dlg.getByLabel("Collection name").fill("Pop guide");
  await hit("Next");
  await dlg.getByLabel("Parts to reserve").fill("2");
  await dlg.getByLabel("Assemblies to reserve").fill("0");
  await dlg.getByLabel("Name DevAA - 100").fill("Jaw");
  await hit("Next");
  await hit("Create collection");
  await click("More");
  await page.screenshot({ path: info.outputPath("menu.png") });
  await click("Archive development");
  await expect(dlg).toContainText("stay reserved");
  await expect(button(dlg, "Archive development")).toBeDisabled();
  await dlg.getByRole("checkbox").check();
  await hit("Archive development");
  await hit("Archived developments");
  await hit("Restore");
  await hit("Restore development");
  await expect(page.locator("#items-list")).toContainText("Jaw");
  await click("More");
  await click("Delete development");
  await expect(dlg).toContainText("Retire 2 part numbers");
  await dlg.getByRole("checkbox").check();
  await hit("Delete development");
  await hit("Retired part numbers");
  await dlg.getByRole("searchbox").fill("devaa100");
  await hit("Review");
  await expect(dlg).toContainText("Reuse is not recommended");
  await dlg.getByText("Reuse this number anyway").click();
  await dlg.getByLabel("New part name").fill("Revised jaw");
  await dlg.getByLabel("Reason for reuse").fill("Original was never built");
  const assign = button(dlg, "Reserve DevAA - 100 for the new part");
  await expect(assign).toBeDisabled();
  await dlg.getByLabel(/Type DevAA/).fill("DevAA - 100");
  await page.screenshot({ path: info.outputPath("reissue.png") });
  await assign.click();
  await expect(page.locator("#items-list")).toContainText("Revised jaw");
  await goto();
  await expect(page.locator("#items-list")).toContainText("Revised jaw");
  expect(errors).toEqual([]);
});
test("a shared draft gets an approval task, and restore reconnects the collection", async ({
  context,
  request,
  page,
  baseURL,
}) => {
  test.setTimeout(65000);
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  const org = "/api/project-engine/part-organization";
  const post = async (path, method, data) => {
    const response = await api.fetch(path, {
      method,
      data,
      headers: { origin: baseURL },
    });
    expect(response.status(), await response.text()).toBe(200);
    return response.json();
  };
  const dev = await (await api.get("/api/development")).json();
  const data = await post("/api/development", "POST", {
    action: "collection",
    name: "Guide test",
    prefix: "DevAA",
    owner: dev.owner,
    revision: dev.revision,
    names: ["Jaw"],
    numbers: ["DevAA - 100"],
  });
  const w = data.spaces[0],
    ref = "development:" + w.id + "/" + w.items[0].id;
  const lists = async () => (await api.get(org)).json();
  const { revision, account, commonStock, pinned, collections } = await lists();
  collections.push({
    id: "test",
    name: "Shared fixtures",
    description: "",
    partIds: [ref],
  });
  await post(org, "PUT", {
    revision,
    account,
    commonStock,
    pinned,
    collections,
  });
  const button = (host, name) =>
    host.getByRole("button", { name, exact: true });
  const dlg = page.getByRole("dialog");
  const hit = (name) => button(dlg, name).click({ timeout: 7000 });
  await page.goto("/items.html?view=development");
  await button(page, "More").click();
  await button(page, "Archive development").click();
  await expect(dlg.getByLabel("Require approval")).toBeChecked();
  await dlg.getByLabel("Request approval").check();
  await expect(dlg.getByLabel("Assume approval on")).toBeVisible();
  await hit("Send requests");
  await expect(dlg).toContainText("Waiting for approvals");
  await hit("Close");
  await page.goto("/tasks.html");
  await page
    .getByRole("link", { name: "Review archive request" })
    .click({ timeout: 9000 });
  await hit("I still need these");
  await expect(dlg).toContainText("Blocked by an objection");
  await hit("Approve archive");
  await expect(dlg).toContainText("Approvals complete");
  await dlg.getByRole("checkbox").check();
  await hit("Archive development");
  await hit("Archived developments");
  expect((await lists()).collections.at(-1).partIds).toEqual([]);
  await hit("Restore");
  await hit("Restore development");
  await expect(dlg).toHaveCount(0);
  expect((await lists()).collections.at(-1).partIds).toEqual([ref]);
});
