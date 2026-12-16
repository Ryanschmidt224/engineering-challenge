# Inventory and purchase orders

## Start with stock

- Open **Inventory → Stock** to add an item, opening count, unit, shelf or bin, preferred vendor, unit price and minimum stock. Only the name and unit are required for a new manual item.
- For a project part or Workshop product, start with its **Inventory** link. This keeps the stock attached to the right item. A Workshop product can share a stock balance across projects. Custom parts use project plus part identity. Different units have separate balances. The SKU is a label and must be unique if supplied.
- The BOM offers **On hand**, **On order** and **Shortage** in Columns. A row shows the quantity still needed after subtracting on-hand stock and outstanding orders, with zero as the minimum. Each row uses the full matching balance. No quantity is reserved, allocated across projects or automatically issued.
- The low-stock filter compares physical stock to the minimum, including equality. Use **Adjust stock** to record issues, returns and corrections with a reason. A count cannot go below zero. Click the item name to see each change, its date and actor, the resulting balance and linked orders.
- Archive an item when empty and free of open orders. Its history stays available. A unit cannot change after a movement or purchase order.

## Place and receive orders

1. Use **Reorder** beside an item or open **Purchase orders** to start a draft. Choose a vendor and an internal buyer from the separate Website settings lists. A purchase order can have up to 40 lines. Choose tracked items for physical stock. Use a description for a service or other untracked purchase.
2. Complete pricing and review the draft. A blank price must be filled before placement. An explicit zero is allowed. Prices use USD and each extended line rounds to cents before the total. Quantities support up to four decimal places.
3. Record placement in the app. You can print or save the PO as a PDF, contact the vendor directly or use the optional vendor portal below. Only placed quantities count toward **On order**. The buyer sees the order in **My tasks** and can record placement and delivery from there.
4. Enter only the quantities that arrived. Leave other lines blank. A partial delivery increases stock by the received amounts and leaves the balance open. Receiving the last outstanding quantity completes the buyer’s task. Untracked lines never add stock.
5. If the vendor cannot deliver the balance, the owner can cancel the remainder. Earlier receipts stay in history and on-hand counts remain intact. A recorded delivery error can be offset with a documented stock adjustment. The original PO receipt remains part of the record.

## Order from Manufacturing

1. On a ready outside operation or the **Create PO** step of a [batch](MANUFACTURING_TASKS.md), choose **Create PO** or add the line to an existing manufacturing draft. Select other ready parts for the same project and vendor. Each batch gets its own line, even if the part number repeats.
2. Choose a buyer. Check the quantity, price and type of each line. Buying a physical item adds stock when received. Outside processing of your own parts is a service. A batch line always covers the full batch as a service. Use separate batches if part of the quantity might come back on a different trip.
3. Check the [shared operation specifications](MANUFACTURING_TASKS.md#check-the-print) on each line. Shared document fields preselect their saved PDFs. Internal fields stay off the PO. Selecting a separate PDF or Dropbox link for the vendor is an explicit choice. Choose **Save draft** or **Review PO → Place order**. Placement advances linked work. Sharing the reviewed order and files with the vendor is a separate action.
4. Receive direct purchases in **Purchase orders**. For a batch, confirm the return in Manufacturing or My tasks. Only the batches marked returned are received. When no pickup step follows the PO, the paperwork step or the final receipt step records the service receipt. Stock changes only at a **Put into stock** step.

Edit linked drafts in Manufacturing. Cancelling a draft frees its lines for another order. Resolve outstanding batch returns before closing a placed order. Manual manufacturing status changes alone do not create or send orders.

An assigned buyer can draft an order from their eligible batch tasks. The server fills in saved prices. The owner supplies any missing prices before placement. Team members see only their assigned tasks and order lines. Prices, private notes, the full inventory and other buyers’ orders are owner-only.

## Share a purchase order with a vendor

1. In **Inventory → Purchase orders**, open an ordered or partially received PO and select **Vendor portal**. Placing an order alone never shares it.
2. Enter the contact, email and revision label. Select saved PDFs from **CAD files**. Use **Add Dropbox model** for individual file links. Give each revision its own Dropbox file and check its permissions. The portal keeps a copy of each selected PDF. Dropbox controls the model and can change its contents or access independently.
3. Use **Preview vendor view** to review the order, including prices, printed order notes and files. Keep internal notes in **Private buyer notes**. Use **Create vendor link** and copy the link or open the invitation draft in your mail app. Review the recipient before sending. The website sends no email.
4. The contact opens the link to print the PO, download drawings, confirm the promised ship date and vendor job number, post a note or request approval. A split shipment is one example. Both sides can refresh to see replies. The buyer’s order in **My tasks** shows follow-up status. The owner reviews and answers requests in the portal.
5. To change a released drawing, use **Issue new revision**, supply a new label, review the entire file selection and publish. Tell the vendor to reopen the link. The new revision requires fresh confirmation. The shared conversation retains past decisions with their original revision labels. Earlier file lists and PDFs remain available to the owner.

Anyone holding the invitation can use it and respond as the listed contact. Share it privately. There is one active link per PO, valid for up to 30 days. The link is available to copy on the page that created it. **Renew link** creates a replacement and disables the old link. **Revoke link**, cancelling the remaining order or receiving the final balance ends portal access. Downloaded files and Dropbox links already shared remain outside this control. Vendors can reopen the original invitation after closing or reloading the page.

The owner manages invitations and approvals. Vendor messages and approvals leave PO lines, stock and manufacturing progress unchanged. Record direct deliveries through **Receive items** and batch returns through the batch handoff. Whole-site backups cover the portal records and issued PDF copies.

## Consistency and recovery

The owner-scoped D1 tables are created on the first inventory change. Reads never seed quantities. One atomic database batch updates the PO, stock movements, balances, revision and command receipt. Reusing a request ID with the same input is safe after a lost response. A conflicting edit requires a refresh and review.

The shared inventory and PO ledger belongs to whole-site backups. Restoring a single project cannot duplicate stock or purchase orders. A copy retains its Workshop links, while its custom part identities belong to the new project.
