import { test, expect } from "@playwright/test";

test("phone navigation loads styled, usable workspaces and all department views", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  test.slow();
  await page.setViewportSize({ width: 390, height: 844 });
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);

  // A successful document response can still leave only the static heading.
  // Verify styling and a control or loaded result on each destination.
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("response", (response) => {
    if (
      response.status() >= 400 &&
      ["script", "stylesheet"].includes(response.request().resourceType())
    )
      failures.push(response.status() + " " + response.url());
  });
  const nav = (name) => page.getByRole("navigation", { name, exact: true });
  const main = nav("Main navigation");
  const link = (group, name) =>
    nav(group).getByRole("link", { name, exact: true });
  const open = (name) => link("Main navigation", name).click();
  const search = (name) => page.getByRole("searchbox", { name, exact: true });
  async function loaded(control) {
    await expect(control).toBeVisible();
    await expect(main).toHaveCSS("display", "flex");
    expect(failures).toEqual([]);
  }

  await page.goto("/items.html");
  await open("Knowledge");
  for (const [title, control] of [
    ["All knowledge", search("Search all knowledge")],
    [
      "Lessons learned",
      page.getByRole("button", { name: "+ Add lesson", exact: true }),
    ],
    ["Reference", search("Search references")],
    ["Calculators", search("Search calculators and references")],
    ["Software", page.getByRole("heading", { name: "LabelingSchmidt" })],
  ]) {
    if (title !== "All knowledge") await link("Knowledge", title).click();
    await loaded(control);
    await expect(link("Knowledge", title)).toHaveAttribute(
      "aria-current",
      "page",
    );
  }

  await open("Parts");
  await loaded(search("Search items"));
  await link("Parts", "Catalog").click();
  await loaded(page.locator("#catalog-search"));
  await link("Parts", "All parts").click();
  await loaded(search("Search items"));

  await open("Orders");
  for (const section of [
    "Customer orders",
    "Quotes",
    "Internal orders",
    "Purchase orders",
    "Receiving",
  ]) {
    if (section !== "Customer orders") await link("Orders", section).click();
    await expect(link("Orders", section)).toHaveAttribute(
      "aria-current",
      "page",
    );
    const filter =
      section === "Quotes"
        ? "Search quotes"
        : section === "Receiving"
          ? "Search deliveries"
          : "Search orders";
    await loaded(search(filter));
    await expect(page.locator("#inventory-error")).toBeEmpty();
  }

  await open("Manufacture");
  for (const title of ["Open", "To Make", "Completed", "Engineering"]) {
    const target = nav("Work Orders").getByRole("link", {
      name: new RegExp("^" + title),
    });
    if (title !== "Open") await target.click();
    await expect(target).toHaveAttribute("aria-current", "page");
    if (title === "Engineering") await loaded(nav("Engineering"));
    else {
      await loaded(page.locator(".shop-body"));
      await expect(page.locator(".shop-body")).toContainText(/\S/);
    }
  }
  for (const title of ["Tasks", "Responsibilities", "Inbox"]) {
    if (title !== "Tasks") await link("Engineering", title).click();
    await expect(link("Engineering", title)).toHaveAttribute(
      "aria-current",
      "page",
    );
    await loaded(page.getByRole("combobox", { name: "Person", exact: true }));
    await expect(
      page.locator("main [role=alert]:visible").filter({ hasText: /\S/ }),
    ).toHaveCount(0);
  }

  await page.getByRole("link", { name: "Departments", exact: true }).click();
  const selector = page.getByLabel("Department", { exact: true });
  for (const department of [
    "Sales",
    "Engineering",
    "Machining",
    "Assembly",
    "Purchasing",
    "Accounting",
    "Shipping",
    "Management",
  ]) {
    await selector.selectOption({ label: department });
    const tabs = nav(department + " views").getByRole("link");
    await loaded(tabs.first());
    const count = await tabs.count();
    expect(count).toBeGreaterThan(1);
    for (let i = 0; i < count; i++) {
      await tabs.nth(i).click();
      await expect(tabs.nth(i)).toHaveAttribute("aria-current", "page");
      await loaded(search("Filter records"));
      await expect(
        page.locator(".department-row, .department-empty").first(),
      ).toBeVisible();
      await expect(page.locator(".department-problem")).toBeEmpty();
    }
  }
});
