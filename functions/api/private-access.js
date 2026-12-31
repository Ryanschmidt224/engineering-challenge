import { privateJson as json } from "./http.js";
import { businessAccess } from "./business-access.js";

// Only these routes have a second, action-specific team authorization check.
// Maintenance, raw backups and every new endpoint default to owner only.
const shared = new Set([
  "/api/development",
  "/api/team",
  "/api/inventory",
  "/api/vendor-orders",
  "/api/rfq",
  "/api/lessons-learned",
  "/api/lessons-learned/photo",
  "/api/workshop",
  "/api/workshop/file",
  "/api/workshop-lookup",
]);

export async function guardPrivateApi(request, env) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/")) return null;
  // These exact handlers enforce their own account, invite, scoped task or per-document access.
  if (
    [
      "/api/accounts",
      "/api/auth",
      "/api/tasks",
      "/api/team/activate",
      "/api/vendor-portal",
      "/api/rfq-portal",
      "/api/quotation",
    ].includes(url.pathname)
  )
    return null;
  const access = await businessAccess(request, env);
  if (
    !access ||
    (!access.admin &&
      !shared.has(url.pathname) &&
      !url.pathname.startsWith("/api/project-engine/"))
  ) {
    return json(
      { error: "Owner sign-in required", code: "OWNER_REQUIRED" },
      401,
    );
  }
  if (
    !["GET", "HEAD"].includes(request.method) &&
    request.headers.get("origin") !== url.origin
  ) {
    return json(
      { error: "Invalid request origin", code: "INVALID_ORIGIN" },
      403,
    );
  }
  if (
    url.pathname === "/api/workshop-lookup" &&
    env.AI_LOOKUP_ENABLED !== "1"
  ) {
    return json(
      {
        error: "AI lookup is paused. You can still enter details manually.",
        code: "AI_PAUSED",
      },
      503,
    );
  }
  return null;
}
