import {
  loadOrganization,
  organizationKey,
  saveOrganization,
} from "./part-organization.js";
import { node } from "./workshop-ui.js";

// A supplier product can represent several separately numbered parts. Never
// mark all of them just because they happen to share a bin or vendor code.
export function stockClassificationKey(item, state) {
  if (item.partId) return item.partId;
  const ref = item.projectId + "/" + item.itemId;
  if (state.partAliases?.[ref]) return state.partAliases[ref];
  if (!item.productId) return "";
  const candidates = new Set();
  for (const [source, product] of Object.entries(state.stockAliases || {})) {
    if (product === item.productId && state.partAliases?.[source])
      candidates.add(state.partAliases[source]);
  }
  if (candidates.size > 1) return "";
  return [...candidates][0] || organizationKey(item);
}

export function classifyStock(organization, key, common) {
  const keys = new Set(organization.commonStock);
  if (common) keys.add(key);
  else keys.delete(key);
  return { ...organization, commonStock: [...keys] };
}

// Save the classification independently of Edit item. A retry after an
// interrupted directory write must never post an inventory transaction.
export function stockClassification(item, state) {
  const key = stockClassificationKey(item, state);
  const host = node("div", "", "ui-actions");
  if (item.archived || !key) {
    host.hidden = true;
    return host;
  }
  const caption = node("label", "", "checkbox"),
    toggle = node("input"),
    note = node("span", "", "muted");
  toggle.type = "checkbox";
  toggle.disabled = true;
  caption.append(toggle, " Common stock");
  note.setAttribute("role", "status");
  const retry = window.BSUI.button("Reload classification", refresh, {
    variant: "quiet",
    small: true,
  });
  host.append(caption, note, retry);
  let organization;
  function failure(error) {
    toggle.disabled = true;
    toggle.checked = !!organization?.commonStock.includes(key);
    note.textContent = error.message;
    retry.hidden = false;
  }
  async function refresh() {
    retry.hidden = true;
    note.textContent = "Checking stock classification…";
    try {
      organization = await loadOrganization();
      toggle.checked = organization.commonStock.includes(key);
      note.textContent =
        "Shown in Parts → Common stock when checked. Edit item controls replenishment.";
      toggle.disabled = false;
    } catch (error) {
      failure(error);
    }
  }
  toggle.onchange = async () => {
    toggle.disabled = true;
    note.textContent = "Saving…";
    try {
      organization = await saveOrganization(
        classifyStock(organization, key, toggle.checked),
      );
      toggle.checked = organization.commonStock.includes(key);
      note.textContent =
        (toggle.checked ? "Included in" : "Removed from") +
        " Common stock. Reorder settings are unchanged.";
      toggle.disabled = false;
    } catch (error) {
      failure(error);
    }
  };
  void refresh();
  return host;
}
