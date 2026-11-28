import { normalizeCadLinks, cadDetails } from "../../assets/cad-link-model.js";

// Owner-only caller. Never follow a user URL or fetch CAD bytes: the destination
// is always Dropbox's metadata endpoint. Credentials stay on the Worker.
export async function cadMetadata(request, env, fetcher = fetch) {
  const raw = await request.text();
  if (raw.length > 5000)
    throw Object.assign(Error("Link is too long."), { status: 413 });
  let url;
  try {
    ({ url } = JSON.parse(raw));
  } catch {
    throw Object.assign(Error("Paste a Dropbox link."), { status: 400 });
  }
  const inferred = cadDetails(url);
  normalizeCadLinks([
    {
      id: "00000000-0000-4000-8000-000000000001",
      name: "CAD",
      url,
      kind: inferred.kind,
    },
  ]);
  let token = env.DROPBOX_ACCESS_TOKEN;
  if (!token && env.DROPBOX_APP_KEY && env.DROPBOX_APP_SECRET) {
    const auth = await fetcher("https://api.dropboxapi.com/oauth2/token", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: env.DROPBOX_APP_KEY,
        client_secret: env.DROPBOX_APP_SECRET,
      }),
    });
    if (!auth.ok)
      throw Object.assign(
        Error("Dropbox connection needs attention. Saved details are kept."),
        { status: 502 },
      );
    token = (await auth.json()).access_token;
    if (!token)
      throw Object.assign(Error("Dropbox connection needs attention."), {
        status: 502,
      });
  }
  if (!token)
    return {
      ...inferred,
      source: "link",
      checkedAt: "",
      message:
        "Detected from pasted link. Live refresh needs a Dropbox connection.",
    };
  const response = await fetcher(
    "https://api.dropboxapi.com/2/sharing/get_shared_link_metadata",
    {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: {
        authorization: "Bearer " + token,
        "content-type": "application/json",
      },
      body: JSON.stringify({ url }),
    },
  );
  if (!response.ok)
    throw Object.assign(
      Error(
        "Could not check Dropbox. Check the link and access; saved details are kept.",
      ),
      { status: 502 },
    );
  const metadata = await response.json();
  if (
    !["file", "folder"].includes(metadata[".tag"]) ||
    typeof metadata.name !== "string"
  )
    throw Object.assign(Error("Dropbox returned unreadable details."), {
      status: 502,
    });
  return {
    ...cadDetails(url, metadata.name, metadata[".tag"]),
    source: "dropbox",
    checkedAt: new Date().toISOString(),
  };
}
