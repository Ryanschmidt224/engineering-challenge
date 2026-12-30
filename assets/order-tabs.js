import { recordTabs } from "./record-tabs.js";
import { node } from "./workshop-ui.js";

export function orderTabs(
  root,
  body,
  order,
  progress,
  shipping,
  invoices,
  log,
) {
  // A closed order may never be visited. Skip its navigation controls until
  // first use, then preserve the same editor while the directory is sorted.
  let mounted = false;
  root.addEventListener("toggle", () => {
    if (!root.open || mounted) return;
    mounted = true;
    const sections = [
      { key: "progress", title: "Order progress", panel: progress },
    ];
    if (shipping)
      sections.push({
        key: "shipping",
        title: order.serviceOnly ? "Delivery" : "Shipping",
        panel: shipping,
      });
    if (invoices)
      sections.push({ key: "invoices", title: "Invoices", panel: invoices });
    if (!log.childElementCount)
      log.append(node("p", "No order activity yet.", "muted"));
    sections.push({ key: "history", title: "Order history", panel: log });
    const url = new URL(location.href);
    const requested =
      url.searchParams.get("customerOrder") === order.id
        ? url.searchParams.get("orderTab")
        : "";
    const selected =
      !shipping && invoices && (!requested || requested === "shipping")
        ? "invoices"
        : requested;
    recordTabs(body, "Order sections", sections, selected, (key) => {
      const next = new URL(location.href);
      next.searchParams.set("customerOrder", order.id);
      next.searchParams.set("orderTab", key);
      history.replaceState(history.state, "", next);
    });
  });
}
