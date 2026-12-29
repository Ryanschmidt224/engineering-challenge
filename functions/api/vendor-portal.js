import { releaseDrawings, checkDrawings } from "./supplier-drawings.js";
import { privateJson } from "./http.js";
import { workspaceFeatures } from "./workspace-features.js";
import { accountUser } from "./accounts.js";
import { readDirectory } from "./team-directory.js";
import { accessHash, changeRelease, publicOrder } from "./vendor-release.js";
import {
  invalidLink,
  ownerRecord,
  reject,
  savePortal,
  vendorRecord,
} from "./vendor-store.js";
import { downloadDrawing, drawingCatalog } from "./vendor-files.js";

const json = (data, status) =>
  privateJson(data, status, { "referrer-policy": "no-referrer" });
async function command(request) {
  const limit = 128 * 1024;
  if (
    !/^application\/json(?:\s*;|$)/i.test(
      request.headers.get("content-type") || "",
    )
  )
    reject(400, "JSON request required.");
  const stream = request.body?.getReader();
  if (!stream) reject(400, "Request body required.");
  const bytes = new Uint8Array(limit);
  let length = 0;
  while (true) {
    const { done, value } = await stream.read();
    if (done) break;
    if (length + value.length > limit) {
      await stream.cancel();
      reject(413, "Portal request too large.");
    }
    bytes.set(value, length);
    length += value.length;
  }
  try {
    const data = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        bytes.subarray(0, length),
      ),
    );
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {}
  reject(400, "Provide a valid portal request.");
}
async function identity(request, env, admin, url) {
  const db = env.WORKSHOP_DB;
  if (admin) {
    const user = await accountUser(request, env);
    if (user?.role !== "admin") reject(401, "Owner sign-in required.");
    const orderId = url.searchParams.get("order");
    return async () => ({
      ownerId: user.id,
      ...(await ownerRecord(db, user.id, orderId)),
    });
  }
  const token = /^Bearer ([0-9a-f]{64})$/.exec(
    request.headers.get("authorization") || "",
  )?.[1];
  if (!token) invalidLink();
  const hash = await accessHash(token);
  return () => vendorRecord(db, hash);
}
async function route(request, env, admin) {
  try {
    const url = new URL(request.url);
    if (!["GET", "POST"].includes(request.method))
      reject(405, "Method not allowed.");
    if (
      request.method === "POST" &&
      request.headers.get("origin") !== url.origin
    )
      reject(403, "Invalid request origin.");
    const load = await identity(request, env, admin, url);
    const features = await workspaceFeatures(env.WORKSHOP_DB);
    if (!features.purchasing) {
      if (!admin) invalidLink();
      reject(
        409,
        "Turn on Purchasing in Website settings to access vendor orders.",
      );
    }
    const ctx = await load();
    ctx.settingsRevision = features.revision;
    if (!admin && ctx.cancelled) {
      if (request.method !== "GET" || url.searchParams.size)
        return json(
          { error: "Order cancelled. Do not ship. Contact the buyer." },
          410,
        );
      return json(publicOrder(ctx));
    }
    if (request.method === "POST") {
      const body = await command(request);
      if (
        admin &&
        [
          "issue",
          "reissue",
          "note",
          "decide",
          "private",
          "voidShipment",
        ].includes(body.action)
      ) {
        const directory = await readDirectory(env, ctx.ownerId);
        ctx.actor =
          directory.people.find(
            (person) => person.id === directory.ownerPersonId,
          )?.name || "Building Schmidt";
      }
      await savePortal(env.WORKSHOP_DB, ctx, body, (state, data, now) =>
        changeRelease(env, state, data, now),
      );
      // Re-load using the same authority, including on an idempotent replay.
      const current = await load();
      if (
        admin &&
        ["issue", "renew"].includes(body.action) &&
        (!current.active || current.hash !== (await accessHash(body.token)))
      )
        reject(
          409,
          "The invitation changed. Refresh the portal before sharing a link.",
        );
      return json(publicOrder(current));
    }
    if (url.searchParams.has("catalog")) {
      if (!admin) reject(403, "Catalog unavailable.");
      const signed = await releaseDrawings(
        env.WORKSHOP_DB,
        ctx.ownerId,
        ctx.order.lines,
      );
      return json({ catalog: await drawingCatalog(env, ctx.ownerId, signed) });
    }
    if (url.searchParams.has("file")) {
      const fileId = url.searchParams.get("file");
      // A restored project can retain an earlier file ID. Resolve downloads
      // against exactly the displayed revision, including in the owner archive.
      const label = url.searchParams.get("release");
      const release =
        !label || label === ctx.portal?.label
          ? ctx.portal
          : admin
            ? ctx.portal?.releases.find((row) => row.label === label)
            : null;
      // Previews must use the retained package even if a project file
      // has since been archived. Unissued copies are never vendor-visible.
      const files =
        admin && !ctx.portal && ctx.order.rfqId
          ? ctx.order.rfqFiles
          : release?.drawings;
      const drawing = files?.find((file) => file.fileId === fileId);
      if (!drawing) reject(404, "Drawing unavailable.");
      if (!admin && !drawing.model)
        checkDrawings(
          await releaseDrawings(env.WORKSHOP_DB, ctx.ownerId, ctx.order.lines),
          [drawing],
          ctx.order.rfqRevision,
        );
      const response = await downloadDrawing(env, drawing).catch((error) => {
        if (error.status === 404)
          return json({ error: "Drawing unavailable." }, 404);
        return json(
          { error: "Could not load this drawing. Ask the buyer to check it." },
          503,
        );
      });
      // A model read can span a cancellation, link rotation, or reissue.
      // Recheck access before returning the verified bytes to the vendor.
      if (!admin) {
        const current = await load();
        if (current.cancelled)
          return json({ error: "Order cancelled. Do not ship." }, 410);
        if (current.portal.label !== ctx.portal.label)
          reject(409, "Refresh the new revision before downloading files.");
      }
      return response;
    }
    return json(publicOrder(ctx));
  } catch (error) {
    if ([400, 401, 403, 404, 405, 409, 413].includes(error.status))
      return json({ error: error.message }, error.status);
    return json(
      { error: "The order could not be loaded. Please try again." },
      503,
    );
  }
}
export const handleVendorOrders = (request, env) => route(request, env, true);
export const handleVendorPortal = (request, env) => route(request, env, false);
