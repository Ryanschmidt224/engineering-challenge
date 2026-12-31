import { canOperate } from "../../assets/department-access.js";

// Every new command starts owner-only. Match the same segmented route the
// dispatcher uses, before command replay, file admission or any data writes.
export function projectAccess(access, method, url, body) {
  if (access.admin) return true;
  if (body?.developmentRelease === true) return false;
  const path = url.pathname.slice("/api/project-engine/".length);
  const [root, project, area, id, action] = path.split("/").filter(Boolean);
  const engineering = access.can("Engineering");
  const shop = access.can("Manufacturing");
  const assembly = access.can("Assembly");
  if (method === "GET") {
    if (root === "projects")
      return !["automatic-backups", "export", "delete"].includes(area);
    return [
      "library",
      "parts",
      "reviews",
      "changes",
      "responsibilities",
      "settings",
      "environment",
      "my-parts",
      "part-organization",
      "directory-layout",
    ].includes(root);
  }
  if (path === "directory-layout" || path === "my-parts") return true;
  if (["library", "cad-metadata", "part-organization"].includes(path))
    return engineering;
  if (path === "responsibilities")
    return engineering && url.searchParams.get("view") === "part-owner-index";
  if (root !== "projects" || !project) return false;
  if (!area) return engineering && method === "PATCH";
  if (area === "items") {
    if (!action) return engineering;
    if (["manufacturing", "manufacturing-notes", "approvals"].includes(action))
      return shop;
    if (["instruction-order", "steps", "records"].includes(action))
      return assembly;
    if (action === "cad-sends") return access.can("Purchasing");
    if (action === "changes") {
      // A question can be raised by anyone. Changing the released design
      // remains an Engineering action, recorded as the signed-in person.
      return (
        ["inquiry", "reply", "concern", "request"].includes(body?.action) ||
        engineering
      );
    }
    return (
      engineering &&
      [
        "assembly-configurations",
        "variants",
        "delete-source",
        "placements",
        "selection",
        "revisions",
        "duplicate",
        "archive",
        "restore",
        "cad-models",
        "releases",
        "conversations",
      ].includes(action)
    );
  }
  if (area === "steps" || area === "records") return assembly;
  if (area === "files") {
    if (action === "admit" && body?.role !== "support") return engineering;
    return (
      (engineering || shop || access.can("Purchasing")) &&
      (id === "prepare" || action === "admit" || action === "bytes")
    );
  }
  return (
    engineering &&
    [
      "library-items",
      "workshop-items",
      "switch-part",
      "link-duplicate",
      "occurrences",
      "media",
      "overview",
      "renumber",
      "history",
    ].includes(area)
  );
}

// A setup save replaces a whole route. Reject an edit to any other
// department's steps, including removal and reassignment in the same save.
export function checkRouteChange(user, previous, next, assembly) {
  if (!user || user.role === "admin") return;
  const requireAccess = () => {
    throw Object.assign(
      Error("This operation belongs to a different department."),
      { status: 403 },
    );
  };
  if (!canOperate(user, null, assembly)) requireAccess();
  const locked = (ops) =>
    (ops ?? [])
      .map((op, i) => [i, op])
      .filter(([, op]) => !canOperate(user, op, assembly));
  if (
    JSON.stringify(locked(previous?.operations)) !==
    JSON.stringify(locked(next?.operations))
  )
    requireAccess();
}
