// HTML uses the asset server's default revalidation. Only generated URLs
// containing a content hash may skip checks on subsequent navigations.
export const STATIC_CACHE_CONTROL = "no-cache";
export function staticCacheHeaders() {
  return {
    "/assets/*": STATIC_CACHE_CONTROL,
    "/static/*": "public, max-age=31536000, immutable",
  };
}
