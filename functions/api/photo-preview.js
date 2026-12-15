// Called only after the owning record has passed the normal access checks.
// Derivatives live in a named Workers cache, never in the backup/file inventory.
// The browser can reuse a preview only with the same cookie. Original delivery
// still uses the file endpoint with no-store.
const CONTENT_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
  "image/gif",
]);

function preview(body) {
  return new Response(body, {
    headers: {
      "Content-Type": "image/webp",
      "Cache-Control": "private, max-age=86400, immutable",
      Vary: "Cookie",
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}

export async function photoPreview(env, url, key, type, ctx) {
  const size = url.searchParams.get("size");
  const edge = size === "thumb" ? 200 : size === "preview" ? 900 : 0;
  if (!edge || !CONTENT_TYPES.has(type) || !env.IMAGES) return null;

  // The object key identifies immutable bytes, including restored file copies.
  // Never use a request URL, cookies or user-provided options as a cache entry.
  const cacheKey =
    url.origin + "/__private-photo-v1/" + edge + "/" + encodeURIComponent(key);
  let cache;
  try {
    cache = await globalThis.caches?.open("photo-previews-v1");
    const hit = await cache?.match(cacheKey);
    if (hit) return preview(hit.body);
  } catch {
    // Cache availability should never prevent a photo from opening.
  }

  try {
    const original = await env.PHOTOS.get(key);
    if (!original) return null;
    const result = await env.IMAGES.input(original.body)
      .transform({ width: edge, height: edge, fit: "scale-down" })
      .output({ format: "image/webp", quality: 85 });
    const output = result.response();
    if (!output.ok || output.headers.get("content-type") !== "image/webp")
      return null;
    // Buffer only the bounded preview. No full-resolution stream is cloned.
    const bytes = await output.arrayBuffer();
    if (!bytes.byteLength) return null;
    if (cache) {
      const save = cache
        .put(
          cacheKey,
          new Response(bytes, {
            headers: {
              "Cache-Control": "max-age=86400",
              "Content-Type": "image/webp",
            },
          }),
        )
        .catch(() => {});
      if (ctx?.waitUntil) ctx.waitUntil(save);
      else await save;
    }
    return preview(bytes);
  } catch (error) {
    // Unsupported or damaged images, a missing service or a quota error must
    // leave the regular, authenticated original available.
    console.warn("Photo resize unavailable", error.code || "resize");
    return null;
  }
}
