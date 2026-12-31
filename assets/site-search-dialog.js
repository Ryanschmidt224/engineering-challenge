import { featureVisibility, rememberMenu } from "./feature-visibility.js";
import { knowledgeRows } from "./knowledge-directory.js";
import { partHref, workOrderHref } from "./part-links.js";
import { asAssembly } from "./project-identity.js";
import { partLabel } from "./project-presentation.js";
import { itemTypeLabel } from "./system-labels.js";
import { shippingHref } from "./shipping-model.js";
import { quoteURL, rev } from "./sales-ui.js";
import { requestResult } from "./request-result.js";

const join = (...values) => values.filter(Boolean).join(" · ");
const inventoryURL = (section, query) =>
  "/inventory.html?" + new URLSearchParams(query) + "#" + section;
function row(type, title, href, ...terms) {
  return {
    type,
    title,
    href,
    text: [title, type, ...terms].join(" ").toLowerCase(),
  };
}

function directoryRow(directory, type, name) {
  return row(
    type,
    name,
    "/departments.html?" + new URLSearchParams({ directory, q: name }),
  );
}

function peopleRows(team) {
  return (team.people || [])
    .filter((p) => !p.archived)
    .map((p) => directoryRow("people", "Person", p.name));
}

function inventoryRows(data, flags) {
  const results = flags.team ? peopleRows(data.team) : [];
  if (flags.purchasing)
    for (const vendor of data.team.vendors)
      if (!vendor.archived)
        results.push(directoryRow("vendors", "Vendor", vendor.name));
  if (flags.production)
    for (const job of data.workOrders)
      results.push(
        row(
          "Work order",
          join(job.number, job.partNumber, job.partName),
          workOrderHref(job.id),
        ),
      );
  if (flags.inventory)
    for (const stock of data.items)
      if (!stock.archived)
        results.push(
          row(
            "Stock",
            join(stock.sku, stock.name),
            inventoryURL("stock", { stock: stock.id }),
            stock.location,
          ),
        );
  if (flags.purchasing)
    for (const order of data.orders)
      results.push(
        row(
          "Purchase order",
          join(order.number, order.vendor),
          inventoryURL("orders", { order: order.id }),
          order.buyer,
        ),
      );
  if (flags.production && flags.inventory) {
    if (flags.purchasing)
      for (const rfq of data.rfqs)
        results.push(
          row(
            "Vendor quote",
            join("RFQ-" + rfq.number, rfq.sku, rfq.name),
            inventoryURL("quotes", { rfq: rfq.id }),
            rfq.operation,
            rfq.vendorNames,
          ),
        );
    const quotes = new Map();
    const customers = new Set();
    for (const quote of data.quotes) {
      quotes.set(quote.id, quote);
      if (quote.customer) customers.add(quote.customer);
      results.push(
        row(
          "Quote",
          join(rev(quote), quote.customer || "Untitled quote"),
          quoteURL(quote.id),
          quote.rfq,
          quote.reference,
          quote.description,
          quote.descriptions,
        ),
      );
    }
    for (const order of data.customerOrders) {
      const internal = order.source === "internal";
      const customer =
        !internal && (quotes.get(order.quoteId)?.customer || order.name);
      if (customer) customers.add(customer);
      const number = internal
        ? order.reference
        : order.salesNumber || "SO-" + order.sequence;
      results.push(
        row(
          internal ? "Internal order" : "Customer order",
          join(
            number,
            order.name,
            order.quoteLineNo && "Line " + order.quoteLineNo,
          ),
          inventoryURL(internal ? "internal-orders" : "customer-orders", {
            customerOrder: order.id,
          }),
          order.reference,
          customer,
          order.description,
          order.sku,
        ),
      );
    }
    for (const name of customers)
      results.push(directoryRow("customers", "Customer", name));
    for (const invoice of data.invoices) {
      const quote = quotes.get(invoice.quoteId);
      results.push(
        row(
          "Invoice",
          join(invoice.number, quote?.customer),
          shippingHref(
            invoice.customerOrderId,
            "invoices",
            invoice.stage === "issued" ? "payments" : "invoices",
            invoice.id,
          ),
          quote?.number,
          quote?.reference,
          invoice.stage,
        ),
      );
    }
  }
  return results;
}

// The private ledger sends only the labels needed to search saved records.
// Keep only a dialog-scoped index, never a cache shared by accounts or tabs.
async function records(flags, signal) {
  const failed = [];
  async function read(path, field, label) {
    try {
      const data = await requestResult(
        path,
        {
          cache: "no-store",
          signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
        },
        { valid: (value) => Array.isArray(value?.[field]) },
      );
      return data;
    } catch {
      failed.push(label);
      return null;
    }
  }
  const useLedger = flags.inventory || flags.production || flags.purchasing;
  const [library, lessons, groups, inventory, team] = await Promise.all([
    read("/api/project-engine/library", "items", "parts"),
    read("/api/lessons-learned", "bits", "lessons"),
    read("/api/project-engine/part-organization", "collections", "collections"),
    useLedger
      ? read("/api/inventory?view=search", "workOrders", "orders and inventory")
      : null,
    // The ledger already includes names. Team-only workspaces must never
    // start a disabled inventory read just to find a person.
    flags.team && !useLedger ? read("/api/team", "people", "people") : null,
  ]);
  const items = library?.items || [];
  const rows = knowledgeRows(lessons?.bits || [], items, false);
  for (const item of items) {
    // Documents and unnumbered catalog products are already in Knowledge.
    if (item.archived || !item.projectId || item.kind === "document") continue;
    rows.push(
      row(
        asAssembly(item) ? "Assembly" : itemTypeLabel(item),
        partLabel(item, item.name),
        partHref(item, { details: true }),
        item.short_name,
        item.manufacturer,
        item.mpn,
        item.sourceProjectName,
      ),
    );
  }
  for (const group of groups?.collections || [])
    rows.push(
      row(
        "Collection",
        group.name,
        "/items.html?" + new URLSearchParams({ category: group.id }),
        group.description,
      ),
    );
  if (team) rows.push(...peopleRows(team));
  if (inventory) rows.push(...inventoryRows(inventory, flags));
  return { rows, failed };
}

function matches(rows, query) {
  const words = query.split(/\s+/);
  const rank = ({ title }) => {
    const name = title.toLowerCase();
    if (name === query) return 0;
    if (name.startsWith(query)) return 1;
    return name.includes(query) ? 2 : 3;
  };
  return rows
    .filter((entry) => words.every((word) => entry.text.includes(word)))
    .sort((a, b) => rank(a) - rank(b));
}

export function initSearch(dialog, input, status, getPages) {
  const list = document.createElement("div"),
    retry = document.createElement("button");
  list.className = "ui-search-results";
  list.addEventListener("click", rememberMenu);
  retry.className = "ui-button ui-button--small";
  retry.textContent = "Retry";
  retry.type = "button";
  status.root.append(retry);
  dialog.append(list);
  let reading, index;
  function reset() {
    reading?.abort();
    reading = index = null;
    render();
  }
  function render() {
    const query = input.value.trim().toLowerCase();
    const pages = getPages().map(({ id, label, href }) =>
      row(
        "Page",
        label,
        href,
        ...(id === "manufacturing" ? ["work orders"] : []),
      ),
    );
    if (query && !reading) {
      reading = new AbortController();
      const { signal } = reading;
      records(featureVisibility({}), signal)
        .catch(() => ({ rows: [], failed: ["records"] }))
        .then((data) => {
          if (signal.aborted || !dialog.open) return;
          index = data;
          render();
        });
    }
    const results = query
      ? matches([...pages, ...(index?.rows || [])], query)
      : pages;
    const failures = query && index?.failed.length;
    retry.hidden = !failures;
    const count =
      results.length === 0
        ? "No matches"
        : results.length === 1
          ? "1 match"
          : results.length + " matches";
    if (!query) status.update("Pages");
    else if (!index) status.update("Searching records…", true);
    else
      status.update(
        count +
          (failures ? " · Could not load " + index.failed.join(", ") : ""),
      );
    const current =
      list.contains(document.activeElement) && document.activeElement.href;
    list.replaceChildren();
    function add(start) {
      const end = Math.min(start + 40, results.length);
      for (const { type, title, href } of results.slice(start, end)) {
        const a = document.createElement("a"),
          label = document.createElement("span"),
          kind = document.createElement("small");
        a.href = href;
        label.textContent = title;
        kind.textContent = type;
        a.append(label, kind);
        list.append(a);
        if (a.href === current) a.focus();
      }
      if (end < results.length) {
        const more = document.createElement("button");
        more.type = "button";
        more.className = "ui-button";
        more.textContent = "Show more";
        more.onclick = () => {
          more.remove();
          add(end);
          list.children[end]?.focus();
        };
        list.append(more);
      }
    }
    add(0);
    if (!current) list.scrollTop = 0;
  }
  input.oninput = render;
  retry.onclick = () => {
    input.focus();
    reset();
  };
  dialog.addEventListener("keydown", (e) => {
    if (e.isComposing || (e.target !== input && !list.contains(e.target)))
      return;
    if (e.key === "Enter" && e.target === input) {
      e.preventDefault();
      list.firstElementChild?.click();
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = e.key === "ArrowDown";
      const target =
        e.target === input
          ? next
            ? list.firstElementChild
            : list.lastElementChild
          : next
            ? e.target.nextElementSibling
            : e.target.previousElementSibling;
      (target || input).focus();
    }
  });
  window.addEventListener("feature-visibility-changed", reset);
  dialog.addEventListener("close", () => {
    reading?.abort();
    window.removeEventListener("feature-visibility-changed", reset);
  });
  render();
}
