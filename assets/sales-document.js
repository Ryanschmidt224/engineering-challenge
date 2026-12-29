import { node } from "./workshop-ui.js";
import { button } from "./ui.js";
import { priorityLabels } from "./manufacturing/lead-time.js";
import {
  dollars,
  quoteLines,
  lineName,
  rev,
  qty,
  dateLabel,
  duration,
  block,
  line,
} from "./sales-ui.js";

// Customer documents are assembled from a small set of display fields.
// Never clone the editor, its hidden cost sections, or the inventory tree.
export function customerPaper(q, invoice) {
  const paper = node("article", "", "sale-paper");
  const lines = quoteLines(q);
  const billed =
    invoice && lines.find((l) => l.lineNo === (invoice.quoteLineNo || 1));
  const doc = invoice || q;
  const issued = invoice ? invoice.issuedAt || invoice.createdAt : q.date;
  const title = invoice ? "Invoice" : "Quotation";
  const reference = invoice ? invoice.number : rev(q);
  paper.append(
    block(
      "sale-line",
      node("strong", "Building Schmidt", "sale-brand"),
      node("h2", title),
    ),
    block("sale-line", node("strong", q.customer), node("strong", reference)),
    line(
      invoice ? "Customer reference" : "Customer RFQ",
      (invoice ? billed.reference : q.rfq) || "—",
    ),
    line("Date", dateLabel(issued)),
  );
  if (invoice)
    paper.append(
      line(
        "Quote",
        rev(q) + (lines.length > 1 ? " · Line " + billed.lineNo : ""),
      ),
      line(
        billed.kind === "service" ? "Delivered" : "Shipped",
        dateLabel(invoice.createdAt),
      ),
    );
  else paper.append(line("Valid through", dateLabel(q.valid)));
  for (const l of invoice ? [billed] : lines) {
    const amount = invoice || l;
    const row = block(
      "sale-document-line",
      line(
        (!invoice && lines.length > 1 ? "Line " + l.lineNo + " · " : "") +
          lineName(l),
        l.partRevision ? "Part rev " + l.partRevision : "",
      ),
      line(
        qty(amount.quantity) + " " + l.unit + " × " + dollars(amount.unitCents),
        dollars(amount.totalCents),
      ),
    );
    if (!invoice) {
      row.append(
        line(
          [l.kind !== "service" && priorityLabels[l.priority], duration(l.days)]
            .filter(Boolean)
            .join(" · "),
          "Ready " + dateLabel(l.ready),
        ),
      );
      if (l.requiresLine)
        row.append(
          node(
            "p",
            "Service starts when equipment on line " +
              l.requiresLine +
              " is ready.",
            "sale-note",
          ),
        );
      if (l.group)
        row.append(node("p", "Approve together · " + l.group, "sale-note"));
      if (
        lines.length > 1 ||
        l.approval === "accepted" ||
        l.approval === "declined"
      )
        row.append(
          node(
            "span",
            l.approval === "accepted"
              ? "Approved"
              : l.approval === "declined"
                ? "Declined"
                : "□ Approve line " + l.lineNo,
            ["accepted", "declined"].includes(l.approval)
              ? "sale-note"
              : "sale-note sale-written",
          ),
        );
    }
    paper.append(row);
  }
  paper.append(
    block(
      "sale-grand",
      line(
        !invoice && lines.length > 1 ? "All lines · USD" : "Total · USD",
        dollars(doc.totalCents),
      ),
    ),
  );
  if (!invoice)
    paper.append(
      node("h3", "Delivery"),
      node(
        "p",
        (q.ready
          ? (lines.length > 1 ? "All lines ready " : "Estimated ready ") +
            dateLabel(q.ready) +
            " if ordered " +
            dateLabel(q.date) +
            "."
          : "Timing subject to confirmation.") + " Transit time excluded.",
      ),
    );
  if (q.notes)
    paper.append(node("h3", "Terms"), node("p", q.notes, "sale-terms"));
  if (!invoice)
    paper.append(
      node(
        "p",
        "Reference " + rev(q) + " on your purchase order.",
        "sale-note",
      ),
    );
  if (!invoice && lines.length > 1)
    paper.append(
      node(
        "p",
        "For a written reply, mark the lines you approve. Include your name, date and PO or reference. Lines in the same group must be approved together.",
        "sale-note sale-written",
      ),
    );
  if (invoice?.stage === "paid")
    paper.append(line("Paid", dateLabel(invoice.paidAt)));
  return paper;
}
// The browser's Print menu and keyboard shortcut skip our button. Isolate
// the customer document for both paths, including invoices nested in orders.
// A closed disclosure can contain other customers' invoices.
function preparePrint(paper) {
  const copy = paper.cloneNode(true);
  copy.classList.add("sale-print");
  document.body.append(copy);
  const clear = () => copy.remove();
  window.addEventListener("afterprint", clear, { once: true });
  return clear;
}

window.addEventListener("beforeprint", () => {
  if (document.querySelector("body > .sale-print")) return;
  const visible = (el) => !el.closest("[hidden], details:not([open])");
  const copies = [...document.querySelectorAll(".sale-paper")].filter(visible);
  if (copies.length === 1) preparePrint(copies[0]);
  else if (
    copies.length > 1 ||
    document.querySelector("#stock:not([hidden]) .sale-editor")
  ) {
    // Never guess which of several open invoices is going to the printer.
    preparePrint(
      node(
        "p",
        "Open the customer copy and choose Print / PDF on the document you want to print.",
      ),
    );
  }
});

export function printDocument(paper) {
  return button("Print / PDF", () => {
    const clear = preparePrint(paper);
    try {
      window.print();
    } catch (error) {
      clear();
      throw error;
    }
  });
}
