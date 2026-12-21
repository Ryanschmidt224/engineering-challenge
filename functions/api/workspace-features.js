import {
  simpleFeatures,
  visibleFeatures,
} from "../../assets/website-settings-model.js";

// Inspect the schema without installing it. A fresh, authenticated request
// before the first visit to Projects must see the same defaults. Existing
// ledgers created before settings existed retain their prior behavior.
export async function workspaceFeatures(db) {
  if (!db) return { ...visibleFeatures(null), revision: null };
  const source = await db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('website_settings','inventory_heads','engine_projects') ORDER BY name='website_settings' DESC LIMIT 1",
    )
    .first();
  if (source?.name !== "website_settings")
    return {
      ...visibleFeatures(source ? null : simpleFeatures),
      revision: null,
    };
  const row = await db
    .prepare("SELECT revision,value FROM website_settings WHERE id='global'")
    .first();
  if (!row) throw Error("Website settings are unavailable.");
  return { ...visibleFeatures(JSON.parse(row.value)), revision: row.revision };
}
