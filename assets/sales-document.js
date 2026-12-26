import { node } from "./workshop-ui.js";
import { button } from "./ui.js";
import { priorityLabels } from "./manufacturing/lead-time.js";
import {
  dollars,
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
      (invoice ? q.reference : q.rfq) || "—",
    ),
    line("Date", dateLabel(issued)),
  );
  if (invoice)
    paper.append(
      line("Quote", rev(q)),
      line("Shipped", dateLabel(invoice.createdAt)),
    );
  else paper.append(line("Valid through", dateLabel(q.valid)));
  paper.append(
    node("hr"),
    line(
      [q.sku, q.description].filter(Boolean).join(" · "),
      q.partRevision ? "Part rev " + q.partRevision : "",
    ),
    line(
      qty(doc.quantity) + " " + q.unit + " × " + dollars(doc.unitCents),
      dollars(doc.totalCents),
    ),
    block("sale-grand", line("Total · USD", dollars(doc.totalCents))),
  );
  if (!invoice)
    paper.append(
      node("h3", "Delivery"),
      node(
        "p",
        priorityLabels[q.priority] +
          " · " +
          duration(q.days) +
          (q.ready
            ? ". Estimated ready " +
              dateLabel(q.ready) +
              " if ordered " +
              dateLabel(q.date) +
              "."
            : ". Timing subject to confirmation.") +
          " Transit time excluded.",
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
