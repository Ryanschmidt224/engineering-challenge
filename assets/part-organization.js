export { organizationKey } from "./project-identity.js";
const endpoint = "/api/project-engine/part-organization";
async function exchange(options) {
  const response = await fetch(endpoint, {
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
    ...options,
  });
  if (response.status === 409)
    throw Error("Parts changed in another tab. Reload before saving again.");
  if (!response.ok)
    throw Error(
      (await response.json().catch(() => null))?.error ||
        "Could not load or save part organization. Try again.",
    );
  return response.json();
}
export const loadOrganization = () => exchange();
export const saveOrganization = ({
  account,
  revision,
  collections,
  pinned,
  commonStock,
}) =>
  exchange({
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      account,
      revision,
      collections,
      pinned,
      commonStock,
    }),
  });
