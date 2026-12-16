// Vendor credentials stay in memory and travel only in the authorization header.
// The owner session has its own route. A vendor page never sends account cookies.
export function invitationToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export function vendorClient({ orderId, token } = {}) {
  const owner = !!orderId && !token;
  if (!owner && (orderId || !/^[a-f0-9]{64}$/.test(token || "")))
    throw Error("Open the private link from your invitation.");
  const endpoint = owner ? "/api/vendor-orders" : "/api/vendor-portal";
  let pending;
  async function send(params = {}, body) {
    const query = new URLSearchParams(params);
    if (owner) query.set("order", orderId);
    const headers = {};
    if (!owner) headers.authorization = "Bearer " + token;
    if (body) headers["content-type"] = "application/json";
    const failed = () =>
      Error(
        body
          ? "Save unconfirmed. Retry the same change or refresh to check the order."
          : "Could not load the order. Check your connection and try again.",
      );
    const response = await fetch(endpoint + (query.size ? "?" + query : ""), {
      method: body ? "POST" : "GET",
      cache: "no-store",
      credentials: owner ? "same-origin" : "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      headers,
      ...(body ? { body: JSON.stringify(body) } : {}),
    }).catch(() => {
      throw failed();
    });
    if (response.ok && params.file) {
      if (
        !response.headers.get("content-disposition")?.startsWith("attachment")
      )
        throw failed();
      return response.blob();
    }
    const data = await response.json().catch(() => null);
    if (!response.ok)
      throw Object.assign(Error(data?.error || failed().message), {
        status: response.status,
      });
    if (
      !data ||
      (params.catalog
        ? !Array.isArray(data.catalog)
        : !data.order || typeof data.revision !== "string")
    )
      throw failed();
    return data;
  }
  return {
    load: () => send(),
    catalog: async () => (await send({ catalog: "1" })).catalog,
    async save(command, expectedRevision) {
      const key = JSON.stringify([command, expectedRevision]);
      if (pending?.key !== key) pending = { key, id: crypto.randomUUID() };
      const record = pending;
      const result = await send(
        {},
        { ...command, expectedRevision, operationId: record.id },
      );
      if (pending === record) pending = null;
      return result;
    },
    async download(fileId, name, release) {
      const file = await send({ file: fileId, release });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    },
  };
}
