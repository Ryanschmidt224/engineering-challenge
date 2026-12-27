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
const guide = "/knowledge.html?view=quote-to-ship";
function itemName(q) {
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
      link("Configurations", "/inventory.html?setup=all#quotes"),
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
        node("h3", "Quote parts, assemblies or custom work"),
        note(
          "Combine catalog items and custom work, check prices and compare delivery options. Drafts and sent quotes leave stock available.",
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
    "Partly accepted",
    "Accepted",
    "Partly ordered",
    "Declined",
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
        ![
          q.customer,
          q.reference,
          q.rfq,
          rev(q),
          ...quoteLines(q).flatMap((l) => [lineName(l), l.reference]),
        ]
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
          node("span", itemName(q)),
          note(
            [q.reference || q.rfq, "Ready " + dateLabel(q.ready)]
              .filter(Boolean)
              .join(" · "),
          ),
        ),
        node("span", label(q), "sale-badge"),
        node(
          "strong",
          q.stage === "accepted"
            ? dollars(
                totalOf(quoteLines(q).filter((l) => l.approval === "accepted")),
              ) + " accepted"
            : dollars(q.totalCents),
        ),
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

function locked(host, q, ctx, preview) {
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
    } else {
      controls.append(
        printDocument(paper),
        action(ctx, "Mark as sent", () => cmd("sendQuote")),
      );
      panel.append(
        note(
          "Mark as sent locks prices and terms. Then create a private approval link or send a PDF using your usual email.",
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
      if (!ordered.length) {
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
      if (q.lines && ((pending && !expired) || q.approvalHash))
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
      if (open.length) void review(host, q, ctx, open);
      if (pending && !expired)
        host.append(
          responses(q, (data) => ctx.save({ ...cmd("acceptQuote"), ...data })),
        );
    }
  }
  host.append(paper);
  if (!preview && q.stage !== "draft") {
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
  if (params.has("setup"))
    return import("./configuration-setup.js")
      .then(({ configurationSetup }) =>
        configurationSetup(host, ctx, params.get("setup")),
      )
      .catch((e) => host.append(note(e.message, true)));
  const id = params.get("quote") || (params.has("configure") ? "new" : null);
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
