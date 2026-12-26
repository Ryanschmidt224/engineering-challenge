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
export function printDocument(paper) {
  return button("Print / PDF", () => {
    // Print only the customer document. A separate top-level article also
    // prevents collapsed details or scroll regions from clipping the invoice.
    const copy = paper.cloneNode(true);
    copy.classList.add("sale-print");
    document.body.append(copy);
    const clear = () => copy.remove();
    window.addEventListener("afterprint", clear, { once: true });
    try {
      window.print();
    } catch (error) {
      clear();
      throw error;
    }
  });
}
