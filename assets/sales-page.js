import { invoiceHref } from "./shipping-model.js";
import {
  register as tradeRegister,
  quoteStages,
  newQuoteStages,
  tradeTable,
  withDetail,
  findControl,
  matches,
} from "./trade-register.js";
import { registerTabs, registerFilter } from "./register-tabs.js";
import { pageById } from "./navigation-pages.js";
import { renderRFQ, requestRegister } from "./rfq-page.js";
import { node } from "./workshop-ui.js";
import { shopDate } from "./order-schedule.js";
import { review } from "./sales-review.js";
import { responses } from "./sales-response.js";
import { invite } from "./sales-invite.js";
import { customerPaper, printDocument } from "./sales-document.js";
import { editor } from "./sales-editor.js";
import {
  action,
  block,
  line,
  note,
  quoteLines,
  lineName,
  totalOf,
  group,
  dollars,
  qty,
  rev,
  dateLabel,
  link,
  quoteURL,
  orderURL,
} from "./sales-ui.js";

const register = "/inventory.html#quotes";
function itemName(q) {
  if (q.worksheet) return "Incomplete draft";
  const lines = quoteLines(q),
    first = lines[0];
  return lines.length > 1
    ? lines.length +
        " lines · " +
        lineName(first) +
        " + " +
        (lines.length - 1) +
        " more"
    : lineName(first) + " × " + qty(first.quantity);
}
function label(q) {
  const lines = quoteLines(q);
  if (q.stage === "accepted") {
    if (lines.some((l) => l.approval === "accepted" && !l.customerOrderId))
      return lines.some((l) => l.approval === "pending")
        ? "Partly accepted"
        : "Accepted";
    return lines.some((l) => l.approval === "pending" && q.valid >= shopDate())
      ? "Partly ordered"
      : "Ordered";
  }
  if (q.stage === "sent" && q.valid < shopDate()) return "Expired";
  return {
    draft: "Draft",
    sent: "Sent",
    superseded: "Superseded",
    declined: "Declined",
  }[q.stage];
}
function customerRegister(newest, ctx, complete, editing) {
  const panel = node("div");
  const title = "Quotes for customers";
  // A partly converted quote still needs attention while a line is pending.
  const closed = new Set(["Ordered", "Declined", "Expired"]);
  const working = [],
    finished = [];
  for (const q of newest) (closed.has(label(q)) ? finished : working).push(q);
  const view = {
    key: "quotes",
    title,
    icon: "person",
    count: working.length,
    total: newest.length,
    panel,
  };
  if (editing) return view;
  const drafts = working.filter((q) => q.stage === "draft");
  const open = working.filter((q) => q.stage !== "draft");
  const search = findControl("Search quotes");
  const filter = registerFilter(
    "Quote view",
    [
      "All in process",
      "Drafts (" + drafts.length + ")",
      "Open (" + open.length + ")",
    ],
    0,
    draw,
  );
  const body = tradeRegister(panel, title, [
    search,
    filter,
    link("Configurations", "/inventory.html?setup=all#quotes"),
  ]);
  quoteStages(
    panel,
    working.length,
    newest.length,
    complete,
    ctx.can("saveQuote") ? quoteURL("new") : null,
    (next) => {
      complete = next;
      filter.selectedIndex = 0;
      search.value = "";
      draw();
    },
  );
  function draw() {
    filter.hidden = complete;
    const rows = [];
    const shown = complete
      ? finished
      : [working, drafts, open][filter.selectedIndex];
    for (const q of shown) {
      if (
        !matches(
          search,
          q.customer,
          q.reference,
          q.rfq,
          rev(q),
          label(q),
          ...quoteLines(q).flatMap((l) => [lineName(l), l.reference]),
        )
      )
        continue;
      const accepted = q.stage === "accepted";
      const value = accepted
        ? totalOf(quoteLines(q).filter((l) => l.approval === "accepted"))
        : q.totalCents;
      rows.push([
        withDetail(
          link(rev(q), quoteURL(q.id)),
          (q.sentAt ? "Sent " : "Saved ") + dateLabel(q.sentAt || q.updatedAt),
        ),
        withDetail(
          node("strong", q.customer || "Untitled quote"),
          q.reference || q.rfq,
        ),
        withDetail(itemName(q), q.ready ? "Ready " + dateLabel(q.ready) : ""),
        withDetail(
          node("strong", q.worksheet ? "—" : dollars(value)),
          accepted ? "Accepted" : "",
        ),
        q.valid ? dateLabel(q.valid) : "—",
        node(
          "span",
          label(q),
          "trade-badge" +
            (accepted ? " is-good" : label(q) === "Expired" ? " is-wait" : ""),
        ),
        link(
          q.stage === "draft" && ctx.can("saveQuote")
            ? "Resume draft"
            : "View quote",
          quoteURL(q.id),
        ),
      ]);
    }
    body.replaceChildren(
      tradeTable(
        [
          "Quote",
          "Customer",
          "Part or service",
          "Total",
          "Valid through",
          "Status",
          "",
        ],
        rows,
        search.value
          ? "No matching quotes."
          : complete
            ? "No completed quotes."
            : [
                "No quotes in process.",
                "No drafts.",
                "No open customer quotes.",
              ][filter.selectedIndex],
        "sale-row",
      ),
    );
  }
  search.oninput = draw;
  draw();
  return view;
}
function invoiceRegister(bills, newest, editing) {
  const panel = node("div");
  const title = "Invoices awaiting action";
  const view = {
    key: "invoice-actions",
    title,
    icon: "document",
    count: bills.length,
    panel,
  };
  if (editing) return view;
  const due = tradeRegister(panel, title, []);
  if (bills.length) {
    for (const bill of bills) {
      const q = newest.find((q) => q.id === bill.quoteId);
      due.append(
        block(
          "trade-bar",
          link(
            bill.number + " · " + (q?.customer || "Customer"),
            invoiceHref(bill),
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
  } else due.append(node("p", "No invoices awaiting action.", "trade-empty"));
  return view;
}
function list(host, quotes, ctx, params, form) {
  host.classList.add("trade-home");
  const newest = quotes
    .filter((q) => q.stage !== "superseded")
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const bills = (ctx.state.invoices || []).filter((i) => i.stage !== "paid");
  const editing = !!form;
  const showInvoices = !editing && params.get("queue") === "invoice-actions";

  const selected =
    ctx.features.purchasing && params.has("rfq")
      ? "vendor-quotes"
      : showInvoices
        ? "invoice-actions"
        : "quotes";
  const complete = params.get("stage") === "complete";
  const views = [
    customerRegister(newest, ctx, complete && selected === "quotes", editing),
  ];
  if (ctx.features.purchasing)
    views.push(
      requestRegister(ctx, complete && selected === "vendor-quotes", editing),
    );
  if (bills.length || showInvoices)
    views.push(invoiceRegister(bills, newest, editing));
  if (editing) {
    const view = views.find((v) => v.key === selected);
    newQuoteStages(view, pageById.get(selected).href);
    view.panel.append(form);
  }
  registerTabs(host, ctx, views, selected, editing);
}
function locked(host, q, ctx, preview) {
  // An unfinished worksheet has no priced lines yet. Show saved inputs
  // without suggesting that its provisional prices are a customer offer.
  if (q.worksheet) {
    const panel = block(
      "sale-panel",
      node("h3", q.customer || "Untitled quote"),
      note("Incomplete draft · Sales is preparing this quote."),
    );
    if (q.rfq) panel.append(line("Customer RFQ", q.rfq));
    for (const [index, row] of q.worksheet.entries()) {
      const item = ctx.state.items.find((item) => item.id === row.stockId);
      const configuration = ctx.state.configurations?.find(
        (rule) => rule.id === row.configuration?.id,
      );
      const name =
        row.description || item?.name || configuration?.name || row.kind;
      panel.append(
        line(
          "Line " + (index + 1) + " · " + name,
          row.quantity == null ? "Quantity pending" : qty(row.quantity),
        ),
      );
      if (row.rawPrice != null || row.fixedCents != null)
        panel.append(
          line(
            "Entered unit price",
            dollars(row.rawPrice != null ? row.rawPrice * 100 : row.fixedCents),
          ),
        );
    }
    if (q.notes) panel.append(note(q.notes));
    host.append(panel);
    return;
  }
  const paper = customerPaper(q);
  const controls = block("sale-actions");
  const panel = block("sale-panel", controls);
  const cmd = (action) => ({ action, quoteId: q.id, date: shopDate() });
  const lines = quoteLines(q);
  const accepted = lines.filter((l) => l.approval === "accepted");
  const ordered = lines.filter((l) => l.customerOrderId);
  const open = accepted.filter((l) => !l.customerOrderId);
  const pending = lines.some((l) => l.approval === "pending");
  const expired = q.valid < shopDate();
  host.append(panel);
  if (q.stage === "draft") {
    if (ctx.can("saveQuote"))
      controls.append(link("Back to draft", quoteURL(q.id)));
    if (
      lines.some((l) => !l.ready || l.unpriced || !l.totalCents) ||
      q.date !== shopDate() ||
      expired
    ) {
      panel.append(
        note(
          "Complete timing, price and rush fees and save a current draft before sending.",
          true,
        ),
      );
    } else if (ctx.can("sendQuote")) {
      controls.append(
        printDocument(paper),
        action(ctx, "Mark as sent", () => cmd("sendQuote")),
      );
      panel.append(
        note(
          "Use Back to draft to adjust dates. Mark as sent locks prices and terms. Then create a private approval link or send a PDF using your usual email.",
        ),
      );
      for (const l of lines) {
        const requested = l.requested || q.requested;
        if (requested && l.ready > requested)
          panel.append(
            note(
              "Line " +
                l.lineNo +
                " is ready after the requested date of " +
                dateLabel(requested) +
                ". Check delivery with your customer.",
              true,
            ),
          );
      }
    }
  } else {
    controls.append(printDocument(paper));
    if (q.stage === "superseded")
      panel.append(
        note("A newer revision replaced this offer. See Quote history below."),
      );
    else {
      const revise = action(
        ctx,
        "New revision",
        () => cmd("reviseQuote"),
        false,
      );
      if (ctx.can("reviseQuote") && !ordered.length) {
        if (!accepted.length) controls.append(revise);
        else
          panel.append(
            group(
              "Change the accepted offer",
              note(
                "A new revision replaces this acceptance and requires fresh customer approval. The original revision and reference stay in history.",
              ),
              revise,
            ),
          );
      }
      if (
        ctx.can("shareQuote") &&
        q.lines &&
        ((pending && !expired) || q.approvalHash)
      )
        panel.append(invite(q, ctx, pending && !expired));
      if (pending && expired)
        panel.append(
          note(
            "Unanswered lines expired. " +
              (ordered.length
                ? "Use a new quote for additional work."
                : "Send a new revision for a fresh approval."),
            true,
          ),
        );
      if (accepted.length || lines.some((l) => l.approval === "declined")) {
        const summary = block(
          "sale-calcs",
          line(
            "Approved · " + accepted.length + " of " + lines.length,
            dollars(totalOf(accepted)),
          ),
        );
        for (const l of lines) {
          const row = block(
            "sale-line",
            node("span", "Line " + l.lineNo + " · " + lineName(l)),
            node(
              "strong",
              [
                l.reference,
                l.customerOrderId
                  ? "Ordered"
                  : {
                      accepted: "Approved",
                      pending: expired ? "Expired" : "Pending",
                      declined: "Declined",
                    }[l.approval],
                dollars(l.totalCents),
              ]
                .filter(Boolean)
                .join(" · "),
            ),
          );
          if (l.customerOrderId)
            row.append(
              link(
                lines.length === 1
                  ? "Open customer order"
                  : "Open order line " + l.lineNo,
                orderURL(l.customerOrderId),
                true,
              ),
            );
          summary.append(row);
        }
        panel.append(summary);
      }
      if (ctx.can("convertQuote") && open.length)
        void review(host, q, ctx, open);
      if (ctx.can("acceptQuote") && pending && !expired)
        host.append(
          responses(q, (data) => ctx.save({ ...cmd("acceptQuote"), ...data })),
        );
    }
  }
  host.append(paper);
  if (!preview && (q.stage !== "draft" || !ctx.can("saveQuote"))) {
    const cost = group(
      "Internal pricing",
      line("Estimated cost", dollars(q.costCents)),
      line(
        lines.some((l) => l.kind === "configured")
          ? "After known costs"
          : "Gross profit on all lines",
        dollars(q.totalCents - q.costCents),
      ),
    );
    for (const l of lines)
      cost.append(
        line(
          "Line " + l.lineNo + " · " + lineName(l),
          dollars(l.costCents) +
            " cost · " +
            dollars(l.totalCents - l.costCents) +
            (l.kind === "configured"
              ? " before final labor and missing costs"
              : " profit"),
        ),
        note("Expedite fees · " + dollars(Math.round(l.fees * 100))),
      );
    host.append(cost);
  }
}
export function renderQuotes(parent, ctx) {
  const host = block("sale-workspace");
  parent.replaceChildren(host);
  const quotes = ctx.state.quotes || [];
  const params = new URLSearchParams(location.search);
  function showNew() {
    const shell = block("sale-workspace");
    parent.replaceChildren(shell);
    list(shell, quotes, ctx, params, host);
  }
  if (params.get("rfq")) {
    if (!ctx.features.purchasing) {
      host.append(note("Purchasing is off."));
      return;
    }
    if (params.get("rfq") === "new" && ctx.can("rfq")) showNew();
    // The first save opens the request in place to keep invitation links.
    return renderRFQ(host, ctx, params, () => parent.replaceChildren(host));
  }
  if (params.has("setup"))
    return import("./configuration-setup.js")
      .then(({ configurationSetup }) =>
        configurationSetup(host, ctx, params.get("setup")),
      )
      .catch((e) => host.append(note(e.message, true)));
  const id = params.get("quote") || (params.has("configure") ? "new" : null);
  if (!id) return list(host, quotes, ctx, params);
  if (id === "new" && ctx.can("saveQuote")) showNew();
  const q = quotes.find((row) => row.id === id);
  const preview = params.get("preview") === "1";
  host.append(block("sale-line", link("All quotes", register)));
  if (!q && id !== "new") {
    host.append(note("This quote could not be found.", true));
    return;
  }
  host.append(
    block(
      "sale-line",
      node("h2", q ? rev(q) : "New customer quote"),
      node("span", q ? label(q) : "Draft", "sale-badge"),
    ),
  );
  if (!q && !ctx.can("saveQuote")) {
    host.append(note("Contact Sales to create a quote."));
    return;
  }
  if (
    !q ||
    ((!preview || q.worksheet) && q.stage === "draft" && ctx.can("saveQuote"))
  )
    editor(host, ctx, q);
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
    if (r.lines)
      for (const l of r.lines) {
        for (const [caption, key] of [
          ["Approved", "accepted"],
          ["Declined", "declined"],
          ["Ordered", "converted"],
        ])
          if (l[key + "At"])
            history.append(
              note(
                [
                  "Line " + l.lineNo,
                  caption + " " + dateLabel(l[key + "At"]),
                  l[key + "By"],
                  l.reference,
                ]
                  .filter(Boolean)
                  .join(" · "),
              ),
            );
      }
    for (const [caption, key] of [
      ["Sent", "sent"],
      ["Accepted", "accepted"],
      ["Ordered", "converted"],
    ])
      if ((!r.lines || key === "sent") && r[key + "At"])
        history.append(
          note(
            caption + " " + dateLabel(r[key + "At"]) + " · " + r[key + "By"],
          ),
        );
  }
  host.append(history);
}
