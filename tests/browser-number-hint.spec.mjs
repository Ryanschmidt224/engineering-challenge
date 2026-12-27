import { expect, test } from "@playwright/test";

const library = "/api/project-engine/library";
const button = (root, name) => root.getByRole("button", { name, exact: true });

async function reserve(api, origin, part_number) {
  const result = await api.post(library, {
    headers: { origin },
    data: {
      operationId: crypto.randomUUID(),
      expectedRevision: null,
      assignNumber: false,
      details: { name: "Fixture " + part_number, part_number },
    },
  });
  expect(result.ok(), await result.text()).toBe(true);
}

test.beforeEach(async ({ request, context, baseURL }) => {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  const origin = new URL(baseURL).origin;
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  for (const value of ["HP100", "HP101"])
    await reserve(context.request, origin, value);
});

async function start(page, name) {
  let reads = 0,
    creates = 0;
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname !== library) return;
    if (
      request.method() === "GET" &&
      url.searchParams.get("numberHints") === "1"
    )
      reads++;
    if (request.method() === "POST") creates++;
  });
  await page.goto("/items.html");
  await button(page, "New item").click();
  const dialog = page.getByRole("dialog", { name: "New item" });
  await dialog.getByLabel("Part Name (Specific)").fill(name);
  const automatic = dialog.getByLabel("Auto assign part number");
  const number = dialog.getByLabel("Part number", { exact: true });
  await expect(automatic).toBeChecked();
  expect(reads).toBe(0);
  await automatic.uncheck();
  return {
    dialog,
    automatic,
    number,
    async suggestion(value, hint) {
      await number.fill(value);
      await expect(button(dialog, "Use " + hint)).toBeVisible();
      await expect(dialog.getByRole("button", { name: /^Use / })).toHaveCount(
        1,
      );
      await expect(number).toHaveValue(value);
    },
    async create(expected) {
      // A suggestion must only edit this field. Save separately and verify
      // what the server actually assigned, including a manual override.
      await expect(number).toHaveValue(expected);
      expect(creates).toBe(0);
      expect(reads).toBe(1);
      await button(dialog, "Create item").click();
      await expect(page).toHaveURL(/project\.html\?partId=/);
      expect(creates).toBe(1);
      const { items } = await (await page.request.get(library)).json();
      expect(items.find((item) => item.name === name)?.part_number).toBe(
        expected,
      );
    },
  };
}

test("A partial or lowercase part number suggests the next number without submitting", async ({
  page,
}) => {
  const { dialog, suggestion, create } = await start(page, "Hydraulic plate");
  // The shorter prefix is a separate series even when a longer one exists.
  await suggestion("H", "H100");
  await suggestion("HP", "HP102");
  await suggestion("hp10", "HP102");
  await button(dialog, "Use HP102").click();
  await create("HP102");
});

test("New number series start at 100 and the phone editor accepts a manual override", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const { dialog, number, automatic, suggestion, create } = await start(
    page,
    "Inspection gauge",
  );
  await suggestion("ZX", "ZX100");
  await page.screenshot({ path: info.outputPath("number-hint-phone.png") });
  expect(
    await dialog.evaluate(
      (el) =>
        el.scrollWidth <= el.clientWidth &&
        document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await automatic.check();
  await expect(number).toBeHidden();
  await expect(button(dialog, "Use ZX100")).toBeHidden();
  await automatic.uncheck();
  await suggestion("ZX", "ZX100");
  await button(dialog, "Use ZX100").press("Enter");
  await expect(number).toHaveValue("ZX100");
  await number.selectText();
  await number.pressSequentially("ZX-DEV-01");
  await create("ZX-DEV-01");
});

test("Late hints use the current input and a conflicting reservation refreshes the suggestion", async ({
  page,
  baseURL,
  context,
}) => {
  let release;
  const wait = new Promise((resolve) => {
    release = resolve;
  });
  await page.route(
    "**/api/project-engine/library?numberHints=1",
    async (route) => {
      await wait;
      await route.continue();
    },
    { times: 1 },
  );
  const { dialog, number } = await start(page, "Revised fixture plate");
  try {
    await number.fill("ZX");
    await expect(dialog.getByText("Checking numbers…")).toBeVisible();
    await number.fill("hp1");
  } finally {
    release();
  }
  await expect(button(dialog, "Use HP102")).toBeVisible();
  await expect(number).toHaveValue("hp1");
  await button(dialog, "Use HP102").click();
  // Another editor claims the proposed number before our save.
  await reserve(context.request, new URL(baseURL).origin, "HP102");
  const [result] = await Promise.all([
    page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === library &&
        r.request().method() === "POST",
    ),
    button(dialog, "Create item").click(),
  ]);
  expect(result.status()).toBe(409);
  await expect(button(dialog, "Use HP103")).toBeVisible();
  await expect(number).toHaveValue("HP102");
  await button(dialog, "Use HP103").click();
  await button(dialog, "Create item").click();
  await expect(page).toHaveURL(/project\.html\?partId=/);
  const { items } = await (await context.request.get(library)).json();
  expect(items.map((item) => item.part_number).sort()).toEqual([
    "HP100",
    "HP101",
    "HP102",
    "HP103",
  ]);
});

test("Manual numbers can be saved when the suggestion service is unavailable", async ({
  page,
}) => {
  await page.route("**/api/project-engine/library?numberHints=1", (route) =>
    route.fulfill({ status: 503, json: { error: "Try later" } }),
  );
  const { number, dialog, create } = await start(page, "Replacement die");
  await number.fill("CUSTOM-428");
  await expect(dialog.getByText("Suggestion unavailable.")).toBeVisible();
  await expect(button(dialog, "Retry")).toBeVisible();
  await create("CUSTOM-428");
});
