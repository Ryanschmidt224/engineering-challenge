# Customer orders and vendor quotes

Under **Quotes & Orders**, open **Quotes** to switch between **Quotes for customers** and **Quote requests to vendors** (RFQs). Both lists default to **In process**. Choose **New** to start a quote or request. Drafts, open responses and approvals stay in process. **Complete** shows ordered, expired and declined customer quotes, or ordered and closed vendor requests. Each list keeps its own search and filters when you switch tabs. Vendor requests require purchasing to be enabled.

Open **Orders** to choose **Customer orders**, **Internal orders** or **Purchase orders**. These use the same three stages. Partially filled orders stay in process. Completed and cancelled records appear under **Complete**. Use **Receiving** for incoming deliveries.

If you leave an edited order or vendor request, choose **Keep editing** to return to it or **Discard changes** to leave. A vendor request can also be saved as a draft. Select an invoice number in **Invoices awaiting action** to review that shipment’s invoice.

## Walk through a sample order

Open **Quotes & Orders → Orders → Customer orders → In process → Example order**. Choose an ordinary three-piece build, an initial shipment from stock or a rejected unit followed by a replacement. Move through the order to see each reservation, issue, inspection, serial number, shipment and invoice. The example runs on a separate in-memory ledger. It never spends a real invoice number, changes inventory or sends a document.

## From a customer request to a shipment

A new tracked assembly line uses the replacement value of its direct components, including the quantity of each. A stocked subassembly is counted once. Check missing costs in **Cost & margin** and enter any negotiated override there. Existing quote values remain intact. Review the added stock quantity before confirming when automatic replenishment needs a larger run.

The customer’s lead time and linked work plan cover the whole batches needed to fill the order. If a customer needs two clamps and the shop builds three at a time, check materials for all three. The spare goes into stock. Separate batches that only restore inventory appear in the confirmation preview and supply plan. They do not delay the customer’s shipment.

1. Start a customer quote. Add a line for each part, configured assembly or service. Review quantity, price and lead time for each line. Save a draft before committing to dates.
2. Review the dates and terms. Mark the quote sent and share a customer approval link or PDF. Only accepted lines can become orders. A customer can decide on other lines later.
3. Confirm the customer's PO reference and the ship date. The shop assigns an SO number. Lines accepted from the same quote under the same customer reference share that number. Each line retains its own quantity, stock coverage and delivery record.
4. Open the order line to trace a shortage. If a supplier will make the whole part, request a finished part quote. To send a part out for just one operation, open that outside operation and request a quote there.
5. Use **Ready to ship** to find covered lines. Verify the quantity and record shipment. Recording an order reserves available stock. Shipping removes the pieces from on-hand stock.

A direct customer order can have an optional unit price. A blank price means unknown. The customer reference remains the value copied by bulk selection.

## From an RFQ to an approved purchase

1. Choose **New** in **Quotes → Quote requests to vendors**. Identify either a finished stock item or one outside operation. A setup may be quoted before a job is released. To buy that operation, select a matching released work order for the full quantity.
2. Select the revision, quantity, reply date, suppliers and saved files. Review the exact files before issuing private links. [Save and compare models](INVENTORY.md#save-and-compare-models) describes the file history and the optional manual PartCheck record.
3. Copy each supplier's link into a separate message. Anyone with that link can act for that supplier until it expires or is revoked. The reply date is a target. Links expire after 30 days. Renew a lost link to replace it. The app never emails suppliers automatically.
4. Compare prices, lead times and terms. Supplier messages stay in their individual conversations. A supplier can attach a PDF up to 128 KB to a response. Use a private note for internal discussion.
5. Select a bid, request review and record engineering and purchasing approval. The owner can record both decisions. A change to the selected bid clears those approvals.
6. Create a PO draft from the approved bid. Check the delivery date and place the order. Share the separate PO portal link with the selected supplier. Issuing an RFQ by itself never authorizes production or increases expected stock.

### When a drawing, model or price changes

For a released work order the file picker only offers PDF drawings from that release. A draft PDF cannot replace a released print. When a request was priced before a job existed, the approved drawings must also match the selected job at conversion. To use a different drawing, review the change and issue the correct release before buying.

A saved model never silently replaces an issued file. Before ordering, put the request on hold and issue a revised package. The earlier round remains available in history.

To revise an order before shipment or receipt, open its RFQ and use **Cancel PO and revise**. Contact the supplier directly to stop work. The old PO is cancelled and its active portal displays a stop notice. The replacement request keeps the original item or operation and supplier. Get a fresh bid and both approvals before placing and sharing the linked replacement PO. After any shipment or delivery, resolve the outstanding order with the supplier before arranging further work.

## Receiving and inspection

A vendor can report multiple shipments. Reporting shipment leaves stock unchanged. Record the quantity that arrived. RFQ purchases require inspection. On ordinary eligible POs choose **Inspect before accepting** to separate arrival from acceptance.

For example, when 12 arrive, accepting 10 and rejecting 2 puts only 10 finished parts into stock. Record the reason for rejection. Two remain due. When the replacements arrive, record and accept those two. A quantity left undecided remains in inspection.

Enter whole pieces for a **pcs** line. Measured stock can use up to four decimal places. If the vendor entered a shipment by mistake, the buyer can open **Vendor portal → Correct a shipment notice**. Choose the latest unreceived notice for the line and enter the shared reason. **Withdraw shipment notice** keeps the original event and records the correction. The vendor can submit the corrected notice. A withdrawal cannot reverse a receipt or inspection.

A manufacturing PO line linked to a work order covers the full lot. Record split deliveries on the same line. For an outside operation, acceptance credits that step of the work order once the entire quantity is accepted. Continue the manufacturing route before adding finished stock. A PO can show several open customer orders using the same items. The list shows demand, while actual allocation still follows stock availability and order priority.

## Planning a delivery

Check the delivery options before quoting a rush fee. **No time saved over Standard** means the complete schedule finishes on the same day or later even though the rush option costs more. Expand the lead time tree to see which step is holding up the order.

When a plan would take material from another customer, review the order reference, the part it loses, its promise and the change in estimated ready date. Keep the current schedule or confirm the change. Cancelling a customer order leaves its work plans in place for review. Follow **Cancel or repurpose** on the order to review each linked plan. Change its build reason or customer and save the schedule, or choose **Cancel plan** to release the material. Released work and purchase orders still need separate review.

For training or commissioning, put the equipment first on the quote. On the **Custom work** line, choose **Start service** and select the equipment line. Enter just the time needed for service. A 17-day build plus two days of training gives 19 workdays. Approve the equipment before or with the service. Delivery waits for all the equipment to be ready or shipped, including any required integration test. Keep **Independent** for work that can start immediately.

## Following a serial number

At final inspection, enter a serial per accepted unit when you need individual traceability. For a batch with serialized components, choose which components went into each unit. A single unit without scrap is matched automatically. Leave rejected components out. Search **Traceability** for the camera serial to find the exact head and station. Older builds without recorded pairs and lot-only builds still show batch history.

The quote and order tree show how many units were excluded by revision or a quality hold. A traced build must match the saved release even when its part number is identical. A supplier label cannot stand in for an internally built serial. Opening balances and purchases with no recorded revision still rely on the shop's own verification.
