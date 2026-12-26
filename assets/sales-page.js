import { node } from "./workshop-ui.js";
import { shopDate } from "./order-schedule.js";
import { forecast } from "./quote-model.js";
import { branch, status } from "./quote-view.js";
import { priorityLabels } from "./manufacturing/lead-time.js";
import { customerPaper, printDocument } from "./sales-document.js";
import { editor } from "./sales-editor.js";
import {
  action,
  block,
  line,
  note,
  field,
  group,
  dollars,
  qty,
  rev,
  dateLabel,
  link,
  quoteURL,
  orderURL,
  snapshot,
} from "./sales-ui.js";

const register = "/inventory.html#quotes";
const guide = "/knowledge.html?view=quote-to-ship";
const itemName = (q) => [q.sku, q.description].filter(Boolean).join(" · ");
function label(q) {
  if (q.customerOrderId) return "Ordered";
  if (q.stage === "sent" && q.valid < shopDate()) return "Expired";
  return {
    draft: "Draft",
    sent: "Sent",
    accepted: "Accepted",
    superseded: "Superseded",
  }[q.stage];
}
function list(host, quotes, ctx) {
  const newest = quotes
    .filter((q) => q.stage !== "superseded")
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const heading = block(
    "sale-line",
    node("h2", "Quotes"),
    block(
      "sale-actions",
      link("From quote to shipment", guide),
      link("New quote", quoteURL("new"), true),
    ),
  );
  host.append(heading);
  const bills = (ctx.state.invoices || []).filter((i) => i.stage !== "paid");
  if (bills.length) {
    const due = group("Invoices awaiting action · " + bills.length);
    for (const bill of bills) {
      const q = newest.find((q) => q.id === bill.quoteId);
      due.append(
        block(
          "sale-line",
          link(
            bill.number + " · " + (q?.customer || "Customer"),
            orderURL(bill.customerOrderId),
          ),
          node(
            "strong",
            (bill.stage === "draft" ? "Ready to issue" : "Awaiting payment") +
              " · " +
              dollars(bill.totalCents),
          ),
        ),
      );
    }
    host.append(due);
  }
  if (!newest.length) {
    host.append(
      block(
        "sale-panel",
        node("h3", "Quote a part or assembly"),
        note(
          "Select a tracked part, check the price and compare delivery options. Drafts and sent quotes leave stock available.",
        ),
      ),
    );
    return;
  }
  const search = node("input", "", "ui-control");
  search.type = "search";
  search.placeholder = "Search by customer, part, quote or reference";
  search.setAttribute("aria-label", "Search quotes");
  const filter = node("select", "", "ui-control");
  filter.setAttribute("aria-label", "Quote status");
  for (const s of [
    "All quotes",
    "Draft",
    "Sent",
    "Accepted",
    "Ordered",
    "Expired",
  ])
    filter.add(new Option(s, s));
  const results = block("sale-register");
  function draw() {
    const term = search.value.trim().toLowerCase();
    results.replaceChildren();
    for (const q of newest) {
      if (filter.selectedIndex && label(q) !== filter.value) continue;
      if (
        ![q.customer, q.reference, q.rfq, rev(q), itemName(q)]
          .join(" ")
          .toLowerCase()
          .includes(term)
      )
        continue;
      const row = link("", quoteURL(q.id));
      row.className = "sale-row";
      row.append(
        block("sale-name", node("strong", rev(q)), node("span", q.customer)),
        block(
          "sale-name",
          node("span", itemName(q) + " × " + qty(q.quantity)),
          note(
            [q.reference || q.rfq, "Ready " + dateLabel(q.ready)]
              .filter(Boolean)
              .join(" · "),
          ),
        ),
        node("span", label(q), "sale-badge"),
        node("strong", dollars(q.totalCents)),
      );
      results.append(row);
    }
    if (!results.children.length) results.append(note("No matching quotes."));
  }
  search.oninput = filter.onchange = draw;
  host.append(
    block("sale-panel", block("sale-actions", search, filter), results),
  );
  draw();
}

async function review(root, q, ctx) {
  const panel = block(
    "sale-panel",
    node("h3", "Confirm customer order"),
    line("Customer PO or reference", q.reference),
  );
  const loading = note(
    "Rechecking availability against open orders and the latest stock…",
  );
  panel.append(loading);
  root.append(panel);
  try {
    const { tree, revision } = await snapshot(q.stockId);
    if (!panel.isConnected) return;
    if (revision !== ctx.state.revision)
      throw Error("Stock changed. Refresh to review current quantities.");
    const today = shopDate();
    const result = forecast(tree, q.quantity, q.priority, today);
    const balance = qty(q.quantity - result.top.used);
    loading.remove();
    panel.append(
      block(
        "sale-metrics",
        line("From stock", qty(result.top.used) + " of " + qty(q.quantity)),
        line("Still needed", balance),
        line("Quoted ready", dateLabel(q.ready)),
        line("Rechecked ready", dateLabel(result.date)),
      ),
    );
    if (q.fromStock !== result.top.used)
      panel.append(
        note(
          "Available at quotation · " +
            qty(q.fromStock) +
            " " +
            q.unit +
            ". The accepted price stays at " +
            dollars(q.totalCents) +
            ".",
          true,
        ),
      );
    if (
      (tree.partRevision || "") !== q.partRevision ||
      (tree.releaseId || "") !== q.releaseId
    ) {
      panel.append(
        note(
          "The part revision has changed. Check the approved design and agree on a new quote before proceeding.",
          true,
        ),
      );
      return;
    }
    if (result.days !== 0)
      panel.append(
        group(
          "Check the limiting step · " + status(result),
          block("quote-body", branch(result.top, result, today)),
        ),
      );
    if (result.fees !== q.fees || result.unpriced)
      panel.append(
        note(
          "Recheck expedite costs before confirming. The customer price is locked.",
          true,
        ),
      );
    const form = block("sale-actions");
    const due = field(
      form,
      "Agreed customer due date",
      q.requested && q.requested >= q.ready ? q.requested : q.ready,
      { type: "date", required: true },
    );
    const warning = block("sale-warning");
    const approve = node("input");
    approve.type = "checkbox";
    const check = node("label", "", "sale-radio");
    check.append(approve, "I reconfirmed the schedule with the customer.");
    warning.append(
      note(
        "The current estimate is later than quoted, misses the agreed date or needs confirmation.",
        true,
      ),
      check,
    );
    const confirm = action(ctx, "Confirm order", () => {
      if (
        !due.reportValidity() ||
        (!warning.hidden && !approve.reportValidity())
      )
        return;
      return {
        action: "convertQuote",
        date: today,
        quoteId: q.id,
        dueDate: due.value,
        reviewedReady: result.date,
        reviewedStock: result.top.used,
        confirmDelay: !warning.hidden && approve.checked,
      };
    });
    function timing() {
      approve.checked = false;
      const delay =
        !result.date || result.date > q.ready || result.date > due.value;
      warning.hidden = !delay;
      approve.required = delay;
    }
    due.oninput = timing;
    timing();
    form.append(confirm);
    panel.append(
      note(
        "Confirming reserves available stock and runs your replenishment rules. On-hand stock changes at shipment.",
      ),
      warning,
      form,
    );
  } catch (e) {
    loading.remove();
    panel.append(note(e.message, true));
  }
}
function locked(host, q, ctx, preview) {
  const paper = customerPaper(q);
  const controls = block("sale-actions");
  const panel = block("sale-panel", controls);
  const cmd = (action) => ({ action, quoteId: q.id, date: shopDate() });
  if (q.stage === "draft") {
    controls.append(link("Back to draft", quoteURL(q.id)));
    if (
      !q.ready ||
      q.unpriced ||
      !q.totalCents ||
      q.date !== shopDate() ||
      q.valid < shopDate()
    ) {
      panel.append(
        note(
          "Complete timing, price and rush fees and save a current draft before sending.",
          true,
        ),
      );
    } else {
      controls.append(
        printDocument(paper),
        action(ctx, "Mark as sent", () => cmd("sendQuote")),
      );
      panel.append(
        note(
          "Send the PDF through your usual email, then mark this revision as sent. This locks its price and terms.",
        ),
      );
      if (q.requested && q.ready > q.requested)
        panel.append(
          note(
            "Ready after the requested date of " +
              dateLabel(q.requested) +
              ". Review the delivery date with your customer.",
            true,
          ),
        );
    }
  } else {
    controls.append(printDocument(paper));
    if (q.stage === "sent") {
      controls.append(
        action(ctx, "New revision", () => cmd("reviseQuote"), false),
      );
      if (q.valid < shopDate())
        panel.append(
          note(
            "This quote has expired. Send a new revision before accepting.",
            true,
          ),
        );
      else {
        const reference = field(controls, "Customer PO or reference", "", {
          maxLength: 80,
          required: true,
        });
        controls.append(
          action(
            ctx,
            "Mark accepted",
            () =>
              reference.reportValidity() && {
                ...cmd("acceptQuote"),
                reference: reference.value.trim(),
              },
          ),
        );
        panel.append(
          note(
            "Record the customer’s approval of this exact revision. Review stock and dates next.",
          ),
        );
      }
    } else if (q.customerOrderId)
      controls.append(
        link("Open customer order", orderURL(q.customerOrderId), true),
      );
    else if (q.stage === "superseded")
      panel.append(
        note("A newer revision replaced this offer. See Quote history below."),
      );
  }
  if (q.stage === "accepted" && !q.customerOrderId) {
    void review(host, q, ctx);
    panel.append(
      group(
        "Change the accepted offer",
        note(
          "A new revision replaces this acceptance and requires fresh customer approval. The original revision and reference stay in history.",
        ),
        action(ctx, "New revision", () => cmd("reviseQuote"), false),
      ),
    );
  }
  host.append(panel, paper);
  if (!preview && q.stage !== "draft") {
    const cost = group(
      "Internal pricing",
      line("Cost", dollars(q.costCents)),
      line("Gross profit", dollars(q.totalCents - q.costCents)),
      line("Target margin", q.margin + "%"),
      line("Expedite fees", dollars(Math.round(q.fees * 100))),
    );
    host.append(cost);
  }
}
export function renderQuotes(parent, ctx) {
  const host = block("sale-workspace");
  parent.replaceChildren(host);
  const quotes = ctx.state.quotes || [];
  const params = new URLSearchParams(location.search);
  const id = params.get("quote");
  if (!id) return list(host, quotes, ctx);
  const q = quotes.find((row) => row.id === id);
  const preview = params.get("preview") === "1";
  host.append(
    block(
      "sale-line",
      link("All quotes", register),
      link("From quote to shipment", guide),
    ),
  );
  if (!q && id !== "new") {
    host.append(note("This quote could not be found.", true));
    return;
  }
  host.append(
    block(
      "sale-line",
      node("h2", q ? rev(q) : "New quote"),
      node("span", q ? label(q) : "Draft", "sale-badge"),
    ),
  );
  if (!q || (!preview && q.stage === "draft")) editor(host, ctx, q);
  else locked(host, q, ctx, preview);
  if (!q) return;
  const history = group("Quote history");
  for (const r of quotes
    .filter((row) => row.number === q.number)
    .sort((a, b) => b.revision - a.revision)) {
    history.append(
      block(
        "sale-line",
        link(rev(r) + " · " + label(r), quoteURL(r.id)),
        node("span", dateLabel(r.date) + " · " + dollars(r.totalCents)),
      ),
    );
    for (const [caption, key] of [
      ["Sent", "sent"],
      ["Accepted", "accepted"],
      ["Ordered", "converted"],
    ])
      if (r[key + "At"])
        history.append(
          note(
            caption + " " + dateLabel(r[key + "At"]) + " · " + r[key + "By"],
          ),
        );
  }
  host.append(history);
}
