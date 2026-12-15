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
3. Print or save the PO as a PDF. Contact the vendor separately and record the placement in the app. Only placed quantities count toward **On order**. The buyer sees the order in **My tasks** and can record placement and delivery from there.
4. Enter only the quantities that arrived. Leave other lines blank. A partial delivery increases stock by the received amounts and leaves the balance open. Receiving the last outstanding quantity completes the buyer’s task. Untracked lines never add stock.
5. If the vendor cannot deliver the balance, the owner can cancel the remainder. Earlier receipts stay in history and on-hand counts remain intact. A recorded delivery error can be offset with a documented stock adjustment. The original PO receipt remains part of the record.

A manufacturing operation and a purchase order are separate records. Marking an operation ordered or received cannot send an order, create a PO or post a second receipt to stock. Team members see only their assigned tasks and order lines. Prices, private notes, the full inventory and other buyers’ orders are owner-only.

## Consistency and recovery

The owner-scoped D1 tables are created on the first inventory change. Reads never seed quantities. One atomic database batch updates the PO, stock movements, balances, revision and command receipt. Reusing a request ID with the same input is safe after a lost response. A conflicting edit requires a refresh and review.

The shared inventory and PO ledger belongs to whole-site backups. Restoring a single project cannot duplicate stock or purchase orders. A copy retains its Workshop links, while its custom part identities belong to the new project.
