import { partMigration } from "./part-migration.js";
import { myParts } from "./my-parts.js";
import { partOrganization } from "./part-organization.js";
import { privateJson as json } from "./http.js";
import { cadMetadata } from "./cad-metadata.js";
import { handleDirectoryLayout } from "./directory-layout.js";
import { handleProjectWorkspace } from "./project-workspace-api.js";
import { businessAccess, departmentDenied } from "./business-access.js";
import { projectAccess } from "./project-access.js";
export async function handleProjectEngine(request, env, ctx) {
  const access = await businessAccess(request, env);
  if (!access) return json({ error: "Owner sign-in required" }, 401);
  const owner = { ...access.user, id: access.ownerId };
  const url = new URL(request.url);
  if (
    request.headers.get("origin") !== url.origin &&
    !["GET", "HEAD"].includes(request.method)
  )
    return json({ error: "Invalid request origin" }, 403);
  const route = url.pathname.slice("/api/project-engine/".length);
  // Project commands are checked after bounded parsing in the dispatcher.
  if (
    (request.method === "GET" || !route.startsWith("projects/")) &&
    !projectAccess(access, request.method, url)
  )
    return departmentDenied();
  if (url.pathname === "/api/project-engine/part-migration")
    return partMigration(request, env, owner);
  if (url.pathname === "/api/project-engine/my-parts")
    return myParts(request, env, owner.id, access.personId);
  if (url.pathname === "/api/project-engine/part-organization")
    return partOrganization(request, env.PHOTOS, owner.id, env.WORKSHOP_DB);
  if (url.pathname === "/api/project-engine/directory-layout")
    return handleDirectoryLayout(
      request,
      env.PHOTOS,
      access.userId,
      url.searchParams,
    );
  if (
    url.pathname === "/api/project-engine/environment" &&
    request.method === "GET"
  ) {
    const version = env.CF_VERSION_METADATA;
    if (!version?.id)
      return json({ error: "Deployment version metadata is unavailable" }, 503);
    return json({
      versionId: version.id,
      versionTag: version.tag || null,
      createdAt: version.timestamp || null,
    });
  }
  if (url.pathname === "/api/project-engine/cad-metadata") {
    if (request.method !== "POST")
      return json({ error: "Method not allowed" }, 405);
    try {
      return json(await cadMetadata(request, env));
    } catch (error) {
      return json(
        {
          error: error.status
            ? error.message
            : "Could not check Dropbox. Previous details are kept.",
        },
        error.status || 400,
      );
    }
  }
  if (!env.WORKSHOP_DB)
    return json({ error: "Project D1 binding is not configured" }, 503);
  return handleProjectWorkspace(request, env, owner, ctx, "simple", access);
}
