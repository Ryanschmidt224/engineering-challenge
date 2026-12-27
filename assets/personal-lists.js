const url = "/api/project-engine/my-parts";

async function request(options) {
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
    ...options,
  });
  const data = await response.json().catch(() => null);
  if (
    !response.ok ||
    !data?.account ||
    !Array.isArray(data.parts) ||
    !Array.isArray(data.collections)
  ) {
    const error = Error(
      data?.error || "Your personal lists couldn't be loaded or saved.",
    );
    error.conflict = response.status === 409;
    throw error;
  }
  return data;
}

export const loadPersonalLists = () => request();
export const savePersonalLists = ({ account, revision, parts, collections }) =>
  request({
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account, revision, parts, collections }),
  });
