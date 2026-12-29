# Customer orders and vendor quotes

Open **Orders → Quotes** to see customer quotes and vendor requests for quotation (RFQs). Use **Customer orders** to see customer lines above vendor purchases. The two lists have independent filters. **Purchase orders** still has the full purchasing directory. **Receiving** lists incoming deliveries.

## Walk through a sample order

Open **Orders → Customer orders → Example order**. Choose an ordinary three-piece build, an initial shipment from stock or a rejected unit followed by a replacement. Move through the order to see each reservation, issue, inspection, serial number, shipment and invoice. The example runs on a separate in-memory ledger. It never spends a real invoice number, changes inventory or sends a document.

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

1. Choose **Request quote** in the vendor list. Identify either a finished stock item or one outside operation. A setup may be quoted before a job is released. To buy that operation, select a matching released work order for the full quantity.
2. Select the revision, quantity, reply date, suppliers and saved files. Review the exact files before issuing private links. [Save and compare models](INVENTORY.md#save-and-compare-models) describes the file history and the optional manual PartCheck record.
3. Copy each supplier's link into a separate message. Anyone with that link can act for that supplier until it expires or is revoked. The reply date is a target. Links expire after 30 days. Renew a lost link to replace it. The app never emails suppliers automatically.
4. Compare prices, lead times and terms. Supplier messages stay in their individual conversations. A supplier can attach a PDF up to 128 KB to a response. Use a private note for internal discussion.
5. Select a bid, request review and record engineering and purchasing approval. The owner can record both decisions. A change to the selected bid clears those approvals.
6. Create a PO draft from the approved bid. Check the delivery date and place the order. Share the separate PO portal link with the selected supplier. Issuing an RFQ by itself never authorizes production or increases expected stock.

### When a drawing, model or price changes

A saved model never silently replaces an issued file. Before ordering, put the request on hold and issue a revised package. The earlier round remains available in history.

To revise an order before shipment or receipt, open its RFQ and use **Cancel PO and revise**. Contact the supplier directly to stop work. The old PO is cancelled and its active portal displays a stop notice. The replacement request keeps the original item or operation and supplier. Get a fresh bid and both approvals before placing and sharing the linked replacement PO. After any shipment or delivery, resolve the outstanding order with the supplier before arranging further work.

## Receiving and inspection

A vendor can report multiple shipments. Reporting shipment leaves stock unchanged. Record the quantity that arrived. RFQ purchases require inspection. On ordinary eligible POs choose **Inspect before accepting** to separate arrival from acceptance.

For example, when 12 arrive, accepting 10 and rejecting 2 puts only 10 finished parts into stock. Record the reason for rejection. Two remain due. When the replacements arrive, record and accept those two. A quantity left undecided remains in inspection.

For an outside operation, acceptance credits that step of the work order. Continue the manufacturing route before adding finished stock. A PO can show several open customer orders using the same items. The list shows demand, while actual allocation still follows stock availability and order priority.
