// Canonical static URLs use HTTP validators, never hand-maintained version labels.
// no-cache permits cached bytes/304 replies, but requires revalidation before reuse.
// This rule applies to static assets only; private/API handlers keep their policies.
export const STATIC_CACHE_CONTROL = "no-cache";
export function staticCacheHeaders() {
  return { "Cache-Control": STATIC_CACHE_CONTROL };
}
