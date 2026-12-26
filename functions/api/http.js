// Use only for private JSON endpoints. Account and sign-in responses have
// separate cookie, retry and cache policies.
export function privateJson(data, status = 200, headers = {}) {
  return Response.json(data, {
    status,
    headers: {
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      ...headers,
    },
  });
}
