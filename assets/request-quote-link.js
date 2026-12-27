import { node } from "./workshop-ui.js";

// Use stable source IDs only. Prices, vendors, files and revision checks
// belong to the saved operation or stock record, never to a URL.
export function requestQuoteLink({
  projectId,
  itemId,
  opId,
  workOrderId,
  stockId,
}) {
  const params = new URLSearchParams({ rfq: "new" });
  for (const [key, value] of Object.entries({
    projectId,
    itemId,
    opId,
    workOrderId,
    stockId,
  }))
    if (value) params.set(key, value);
  const anchor = node(
    "a",
    opId ? "Request quote" : "Request finished part quote",
    "ui-button ui-button--small",
  );
  anchor.href = "/inventory.html?" + params + "#quotes";
  return anchor;
}
