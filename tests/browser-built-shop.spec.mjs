import { test, expect } from "@playwright/test";
import { buildAssets } from "../scripts/build-assets.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("compiled inventory opens both shop queues and customer orders", async ({
  page, context, request, baseURL,
}) => {
  const { cookie } = await (await request.post("/__test__/reset?engine=1")).json();
  const at = cookie.indexOf("=");
  await context.addCookies([{
    name: cookie.slice(0, at), value: cookie.slice(at + 1), url: baseURL,
    httpOnly: true, sameSite: "Strict",
  }]);
  // Serve the production bundle while keeping the fixture's authenticated API.
  const out = await mkdtemp(join(tmpdir(), "compiled-shop-"));
  await buildAssets(out);
  await page.route(/\/(inventory\.html|static\/.*)(\?.*)?$/, route => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ path: join(out, path) });
  });
  page.on("console", message => {
    if (message.type() === "error") console.error(message.text());
  });
  page.on("pageerror", error => console.error(error.message));
  await page.goto("/inventory.html#manufacturing");
  const picker = page.locator(".inventory-heading").getByLabel("Assigned to");
  await expect(picker).toBeVisible();
  await page.getByRole("link", {name:"Assemble",exact:true}).click();
  await expect(page.getByRole("heading", {name:"To Assemble",exact:true})).toBeVisible();
  await expect(picker).toBeVisible();
  await page.goto("/inventory.html#customer-orders");
  await expect(page.getByRole("navigation", {name:"Order types"}).getByRole("link")).toHaveCount(3);
  await expect(picker).toHaveCount(0);
  await page.getByRole("link", {name:"Manufacture / Assemble",exact:true}).click();
  await expect(picker).toBeVisible();
  await rm(out, {recursive:true,force:true});
});
