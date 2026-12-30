import { loadNavigationPreferences } from "./navigation-preferences.js";
import { pageById, pageVisible } from "./navigation-pages.js";
import { featureVisibility } from "./feature-visibility.js";
import { loadWebsiteSettings } from "./website-settings-client.js";
import { requestResult } from "./request-result.js";
import { node } from "./workshop-ui.js";
import { link, quoteURL, orderURL, rev } from "./sales-ui.js";

// There is no separate customer master. Group the exact customer names on
// recorded quotes and orders, retaining a link to each underlying record.
function customers({ quotes, customerOrders }) {
  const groups = new Map();
  function add(name, label, href) {
    if (!name?.trim()) return;
    if (!groups.has(name)) groups.set(name, { name, links: [] });
    groups.get(name).links.push({ label, href });
  }
  const quoted = new Map();
  for (const quote of quotes) {
    quoted.set(quote.id, quote.customer);
    add(quote.customer, rev(quote), quoteURL(quote.id));
  }
  for (const order of customerOrders)
    if (order.source === "customer")
      add(
        quoted.get(order.quoteId) || order.name,
        order.salesNumber || "SO-" + order.sequence,
        orderURL(order.id),
      );
  return [...groups.values()];
}

export async function showDirectory(id) {
  const page = pageById.get(id);
  const title = page.label;
  document.querySelector(".department-heading h1").textContent = title;
  document.title = title + " — Building Schmidt";
  document.querySelector(".department-switch").remove();
  const feedback = document.querySelector(".department-feedback");
  feedback.textContent = "Loading " + title.toLowerCase() + "…";
  try {
    const [settings, preferences] = await Promise.all([
      loadWebsiteSettings(),
      loadNavigationPreferences().catch(() => null),
    ]);
    if (
      !settings ||
      !pageVisible(page, featureVisibility(), preferences?.user)
    ) {
      feedback.textContent = "This feature is off in Website settings.";
      return;
    }
    const sales = id === "customers";
    const data = await requestResult(
      sales ? "/api/inventory?view=departments" : "/api/team",
      { credentials: "same-origin", cache: "no-store" },
    );
    const rows = (
      sales ? customers(data) : data[id].filter((row) => !row.archived)
    ).sort((a, b) => a.name.localeCompare(b.name));
    const body = node("div", "", "department-body"),
      toolbar = node("div", "", "department-toolbar"),
      list = node("div");
    const filter = node("input", "", "ui-control");
    filter.type = "search";
    filter.placeholder = "Search " + title.toLowerCase();
    filter.setAttribute("aria-label", filter.placeholder);
    filter.value = new URLSearchParams(location.search).get("q") || "";
    toolbar.append(filter);
    if (sales)
      toolbar.append(
        link("Customer orders", pageById.get("customer-orders").href),
      );
    else if (preferences?.user.role === "admin")
      toolbar.append(
        link("Manage " + title.toLowerCase(), "/website-settings.html#" + id),
      );
    function render() {
      list.replaceChildren();
      const term = filter.value.trim().toLowerCase();
      for (const entry of rows) {
        const detail = [entry.position, entry.departments?.join(", ")]
          .filter(Boolean)
          .join(" · ");
        if (
          ![entry.name, detail, ...(entry.links || []).map((row) => row.label)]
            .join(" ")
            .toLowerCase()
            .includes(term)
        )
          continue;
        const row = node("div", "", "department-row");
        row.append(node("strong", entry.name));
        if (entry.links) {
          const records = node("div", "", "department-actions");
          for (const item of entry.links)
            records.append(link(item.label, item.href));
          row.append(records);
        } else row.append(node("span", detail));
        list.append(row);
      }
      if (!list.childElementCount)
        list.append(
          node(
            "p",
            term ? "No matches." : "No " + title.toLowerCase() + " yet.",
            "department-empty",
          ),
        );
    }
    filter.oninput = render;
    body.append(toolbar, list);
    document.getElementById("department-content").replaceChildren(body);
    render();
  } finally {
    if (feedback.textContent.startsWith("Loading")) feedback.textContent = "";
  }
}
