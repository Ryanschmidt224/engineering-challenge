import { pageById, pageVisible } from "../../assets/navigation-pages.js";
import { workspaceFeatures } from "./workspace-features.js";
import { orderFields } from "../../assets/order-fields.js";
import { readBounded } from "./project-engine-files.js";
import { engineJSON as json } from "./project-workspace-api.js";

// Save only presentation settings. Search, filters and selected records stay
// on the device. Hidden fields keep their widths when features are paused.
const projects = new Set([
  "project_number",
  "name",
  "owner_name",
  "category",
  "prefix",
  "description",
  "modified_at",
  "created_at",
  "size_bytes",
  "part_qty",
  "unique_parts",
]);
const parts = new Set([
  "number",
  "name",
  "owner",
  "mfg",
  "type",
  "revision",
  "qty",
  "available",
  "where",
  "collections",
  "committed",
  "producing",
  "openOrders",
  "bin",
  "manufacturer",
  "mpn",
]);
const development = new Set([...parts, "material"]);
const navigation = pageById;
const directories = new Map([
  ["navigation", navigation],
  ["projects", projects],
  ["parts", parts],
  ["development", development],
  ...Object.entries(orderFields).map(([key, fields]) => [
    key,
    new Set(fields.map(([field]) => field)),
  ]),
]);
const record = (value) =>
  !!value && typeof value === "object" && !Array.isArray(value);
const only = (value, keys) =>
  record(value) && Object.keys(value).every((key) => keys.includes(key));
const integer = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;

function validColumns(columns, fields) {
  const keys = ["visible", "widths"];
  const partList = fields === parts || fields === development;
  if (!partList) keys.push("order");
  if (fields === projects) keys.push("ownerCaption");
  if (!only(columns, keys)) return false;
  const { visible, widths, order, ownerCaption } = columns;
  const distinct = (list) =>
    Array.isArray(list) &&
    list.length <= fields.size &&
    list.every((key) => fields.has(key)) &&
    new Set(list).size === list.length;
  return (
    distinct(visible) &&
    (((fields === projects || partList) && visible.includes("name")) ||
      visible.includes(fields === projects ? "project_number" : "number")) &&
    (order === undefined ||
      (distinct(order) && visible.every((key) => order.includes(key)))) &&
    (ownerCaption === undefined || typeof ownerCaption === "boolean") &&
    record(widths) &&
    Object.entries(widths).every(
      ([key, width]) => fields.has(key) && integer(width, 68, 1600),
    )
  );
}

function validLayout(layout, fields) {
  // IDs are resolved against the shared directory. An account can never store
  // a redirect URL, record identifier, or query string as a shortcut.
  if (fields === navigation) {
    if (!only(layout, ["pins", "home"])) return false;
    const { pins, home } = layout;
    return (
      (home === null || navigation.has(home)) &&
      (pins === null ||
        (Array.isArray(pins) &&
          pins.length <= navigation.size &&
          new Set(pins).size === pins.length &&
          pins.every((id) => navigation.has(id))))
    );
  }
  const toggles = ["grouped", "preview", "thumbnails"];
  return (
    only(layout, [...toggles, "view", "width", "columns"]) &&
    toggles.every(
      (key) => !(key in layout) || typeof layout[key] === "boolean",
    ) &&
    (!("view" in layout) ||
      ["details", "list", "tiles"].includes(layout.view)) &&
    (!("width" in layout) || integer(layout.width, 23, 45)) &&
    (!("columns" in layout) || validColumns(layout.columns, fields))
  );
}

const layoutKey = (account, directory) =>
  "directory-layouts/" + account + "/" + directory + ".json";

export async function landingPage(request, env, user) {
  if (user?.role !== "admin" && !user?.teamMember)
    return "/project-signin.html";
  const fallback = user.teamMember ? "/departments.html" : "/items.html";
  try {
    const [saved, features] = await Promise.all([
      env.PHOTOS.get(layoutKey(user.id, "navigation")),
      workspaceFeatures(env.WORKSHOP_DB),
    ]);
    if (!saved) {
      // Older owner accounts chose a department locally, with a cookie that
      // marked this browser. Their first account save supersedes that marker.
      const legacy = "bs-department-" + encodeURIComponent(user.id) + "=1";
      if (
        request.headers
          .get("cookie")
          ?.split(";")
          .some((v) => v.trim() === legacy)
      )
        return "/departments.html";
    } else {
      const { home } = await saved.json();
      const page = pageById.get(home);
      if (page && pageVisible(page, features, user)) return page.href;
    }
    const quotes = pageById.get("quotes");
    if (user.role === "admin" && pageVisible(quotes, features, user))
      return quotes.href;
  } catch {
    // A preference outage must not lock people out of the workspace.
  }
  return fallback;
}

export async function handleDirectoryLayout(request, bucket, user, params) {
  const account = user.id;
  const directory = params.get("directory");
  const fields = directories.get(directory);
  if ([...params].length !== 1 || !fields)
    return json({ error: "Choose a valid directory." }, 400);
  const key = layoutKey(account, directory);
  // The header needs only this account's navigation defaults, never the
  // account record or the shared workspace owner's identity.
  const identity =
    fields === navigation
      ? {
          user: {
            id: account,
            role: user.role,
            teamMember: !!user.teamMember,
            personId: user.personId ?? null,
            departments: user.departments ?? [],
          },
        }
      : {};
  const result = (layout, revision, status = 200) =>
    json({ account, layout, revision, ...identity }, status);
  async function current(status) {
    const object = await bucket.get(key);
    if (!object) return result(null, null, status);
    const layout = await object.json();
    if (!validLayout(layout, fields))
      return json({ error: "Saved layout unavailable." }, 503);
    return result(layout, object.etag, status);
  }
  if (request.method === "GET") return current(200);
  if (request.method !== "PUT")
    return json({ error: "Method not allowed" }, 405);
  // A tab can outlive a sign-out and sign-in. The header may veto a stale
  // save but never selects the account or the storage key.
  const loadedAccount = request.headers.get("x-layout-account");
  if (loadedAccount !== null && loadedAccount !== account) return current(409);
  if (
    !/^application\/json(?:\s*;|$)/i.test(
      request.headers.get("content-type") || "",
    )
  )
    return json({ error: "Use a JSON request." }, 415);
  let body;
  try {
    const bytes = await readBounded(request, 4096);
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    return json(
      { error: "Invalid layout request." },
      error.status === 413 ? 413 : 400,
    );
  }
  if (
    !only(body, ["layout", "expectedRevision"]) ||
    !validLayout(body.layout, fields) ||
    !(
      body.expectedRevision === null ||
      (typeof body.expectedRevision === "string" &&
        /^[a-zA-Z0-9_-]{1,128}$/.test(body.expectedRevision))
    )
  )
    return json({ error: "Invalid directory layout or revision." }, 400);
  const { layout, expectedRevision } = body;
  // Competing first saves and stale tabs must not overwrite newer settings.
  const saved = await bucket.put(key, JSON.stringify(layout), {
    onlyIf:
      expectedRevision === null
        ? { etagDoesNotMatch: "*" }
        : { etagMatches: expectedRevision },
    httpMetadata: { contentType: "application/json" },
  });
  return saved ? result(layout, saved.etag) : current(409);
}
