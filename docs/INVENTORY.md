# Inventory, orders and production

## Simple Mode

Open **Account → Website settings → Features**. Changes apply to the entire workspace. New workspaces start with just Parts, Projects and Knowledge. Existing workspaces keep their settings.

Choose **Use Simple Mode**, review the effect on everyone and confirm **Switch to Simple Mode**. You can still manage parts, drawings, projects, BOM quantities, manufacturing setups, instructions, tests and revisions. Existing balances, open orders, assignments and history stay saved. Stock movements, production releases, purchasing, vendor access and team workflows pause.

Choose **Restore previous features** to review the saved selection. Check stock, reorder points and outstanding work before resuming automation. You can also turn features on individually.

- **Show inventory** enables stock, locations and adjustments. To start tracking selected parts, open **Parts → Bulk Select**, check the parts and choose **Track inventory**. Review each starting quantity and click **Start tracking**. Zero starts an empty balance. Existing balances are skipped.
- **Show purchasing** enables vendors, purchase orders and receiving. Services can be ordered without stock tracking. Stock-linked receipts wait until inventory is enabled. Valid vendor links work again when purchasing resumes.
- **Team management** adds people, departments, ownership and engineering responsibilities. Turning it off keeps existing assignments.
- **Production management** groups orders, operations and engineering under Work Orders. You can run manual work orders without stock tracking. Customer and internal orders require both inventory and production. Work tied to stock waits while inventory is off.
- **Automatic replenishment** uses the features you enable. Inventory and production can release eligible work. Inventory and purchasing can prepare purchase drafts. Production and purchasing can prepare outside-service drafts. A draft still requires someone to place the order.

## Start with stock

- Open a part or Workshop product and select **Inventory**. This keeps stock attached to the right item. Project placements of the same company part or Workshop product can share a stock balance. A pinned product keeps its own selection. Different units have separate balances. The SKU is a label and must be unique if supplied.
- From a stock item, choose **Back to stock** and filter by **All stock**. You can also open `/inventory.html#stock` directly. Choose **Add item** for general stock. A manual item requires only a name and unit. Optionally enter the opening count, bin, vendor, price and minimum stock.
- The project BOM offers **On hand**, **Reserved**, **Available**, **On order**, **In production** and **Shortage** in Columns. Row shortage subtracts available stock, outstanding orders and work in production from that row’s quantity. Each row is a separate estimate. Use **Plan supply** for the combined requirement.
- The low-stock filter compares physical stock to the minimum, including equality. Use **Adjust stock** to record issues, returns and corrections with a reason. A count cannot go below zero. Click the item name to see each change, its date and actor, the resulting balance and linked orders.
- Open a stock item to see its available locations, material requirements, production orders, purchase orders and stock history. Selecting a tab keeps it open on refresh. Items with only stock history show it directly.
- Archive an item when empty and free of open orders. Its history stays available. A unit cannot change after a movement or purchase order.

## Quote to shipment

For a walkthrough, open **Knowledge → From quote to shipment**. Expand each stage of the A1 example or use **Expand all**. Links follow your feature settings.

1. In **Quotes & Orders → Quotes → Quotes for customers**, choose **New**. Enter the customer, RFQ and terms. Choose **Save draft** to set the requested ready date and expiration. Valid through defaults to 30 days. When leaving an edited quote, choose **Save draft and leave**, **Continue editing** or **Discard changes**. An incomplete draft can be reopened in Quotes and must be completed before sending. Save before closing the browser. Recovery after refresh depends on temporary storage in that tab. Use **Add line** to combine up to 30 lines with separate quantities, prices, dates and lead times. For **Off the shelf**, set a selling price in Inventory or enter a price on that quote. The supplier price stays separate. **Custom part** uses saved operation costs and editable material, setup, rate and margin inputs. **Custom work** covers separately priced labor or services with an entered lead time and no stock.
2. Compare priorities on tracked items. Inspect the limiting branch. The estimate gives direct sales first claim on available pieces, then shares remaining materials, dated receipts and surplus in displayed order. Each new proposed lot uses its own minimum and pack size. Workdays exclude weekends. The schedule omits freight, holidays and competing machine loads. Jobs and services are assumed to start independently. Include dependent custom steps in a part’s routing. Shipping together uses the last ready date.
3. Give lines the same **Approval group** when their prices depend on joint acceptance. The group ties the decision together. A draft, sent offer or approval leaves stock unreserved. **Customer preview** shows the printable document. **Mark as sent** locks pricing. Send a PDF or use **Create approval link** and send the link privately. A link holder can read and respond to this revision until it expires at the end of the stated date in Arizona. The supplied name is self-reported. Use **Revoke link** or **Replace approval link** to invalidate a link. A new revision also disables previous access.
4. Refresh Quotes to see an online response. To record written approval yourself, enter a customer PO or reference. Use **Mark accepted** for one item or choose the relevant lines and **Record response**. Unanswered lines remain pending until expiry. The same PO can cover later approvals on that revision. Check the recalculated availability and dates for approved lines. Reconfirm delays with the customer. **Confirm order** creates a linked order entry for each newly approved line, reserves available pieces and checks replenishment. Once ordered, use a new quote for different terms.
5. Under **Customer orders**, open the order and expand **Order progress**. Follow the limiting purchase, operation or component. Check expected supplies and existing jobs before planning work or drafting purchases. Use **Same PO** to move between related entries.
6. **Ship order** posts the actual quantity from the chosen location. **Record delivery** completes service units without stock movement. Each shipment or delivery creates a draft invoice for those units at the accepted line price. Print or save its PDF, send it and choose **Mark issued**. Use **Mark paid** after receiving payment. Once no units or payments remain outstanding, enter actual costs and choose **Close sale** to compare profit with that line’s estimate.

Quotes and invoices use the owner inventory ledger and whole-site recovery. Existing single-item records remain readable. Direct orders remain available. The site does not send email, process payments, calculate tax or arrange freight.

## Sell a configurable assembly or kit

1. Track the numbered parts in pieces and group the alternatives in Parts collections. In **Quotes & Orders → Quotes → Configurations**, choose **New configuration**. Give the offer a unique sales number and enter its base price. Use Assembly for integration and test, or Kit for packing and inspection.
2. Offer the eligible options from each collection. Choose one, optional and required groups support alternatives, extras and fixed components. A price adjustment applies once per system. A quantity of two consumes two components. Block incompatible pairs and set the final workdays per batch at each priority. Unspecified final times use Standard.
3. Choose **Configure** to prepare a line. For example, an inspection system can offer one machine and one compatible computer plus a required cable. A change can suggest a compatible choice later in the form. A named build recalls the selection at current prices and availability. An agreed selling price applies only to its quote line.
4. Check the lead time tree. The slowest component path determines when final work can begin. Three systems at two per batch require two batches. Estimates include recorded component costs and known rush fees. Allow for unrecorded costs and final labor separately.
5. After approval and order confirmation, the selected components share the normal stock queues. The order holds the agreed configuration and price. For **Assembly**, open the WO-INT job in Work Orders or on the customer line. Record the number integrated and the test result. Each passing quantity becomes eligible for shipment. A failure stays in history and can be retested. **Kit** can ship directly after packing. Ship whole systems, including partial shipments up to the number ready. Each shipment deducts its component picks and invoices the system once.

Setup and presets use the owner inventory ledger and participate in its revision check and whole-site backup. Changes to collections do not edit published options. Part setup changes create a new sales revision. Quotes retain component identities, quantities, prices and release references. A changed engineering release requires review. The sales number has no separate stock balance. Final work is tracked on the customer order.

## Record an order

Open **Quotes & Orders → Customer orders** for a sale or **Quotes & Orders → Internal orders** for an internal request. Each entry has one stock item, quantity and reference. Recording the order reserves available pieces immediately. On-hand stock stays the same until you ship to a customer or issue to an internal requester. Unfilled quantities wait for stock in the order received. Open the entry to ship or issue part of the quantity, choose a bin or cancel the balance. Cancellation frees unissued stock and removes any remaining shortage from the calculation. Review any existing work orders and purchase orders separately before cancelling them.

Use **Quotes & Orders → Purchase orders** to review drafts and placed orders. **Quotes & Orders → Receiving** lists outstanding deliveries. A receipt adds stock only for tracked inventory lines.

## Plan stock before release

A plan makes a soft claim on inventory. Ten on hand against a planned requirement of eleven leaves one short. If a customer orders five, the customer gets five firm reservations, the plan keeps five soft allocations and the shortage becomes six. On hand remains ten until shipment or issue. A released job keeps its firm reservations.

Set a **target stock** level to top up to a balance when the reorder point is reached. Leave the target unset for fixed lots. A minimum order quantity and order multiple apply once to the combined net shortage. For example, a gap of 13 with a minimum of 15 and packs of 10 suggests 20. The existing reorder settings still control automation. On a purchased item, set supplier days for quotes. A blank lead time requires confirmation. Zero means same day.

A fixed build of three adds three units even if two are already on the shelf. With one promised sale, that leaves four available after the build and shipment. To finish with five, plan four additional units instead.

## Set up automatic replenishment

### Purchased stock

Open **Inventory** on a purchased part and edit its stock item. Set **Minimum stock**, **Purchase quantity**, **Preferred vendor** and **Purchasing owner**. At or below the minimum, the system prepares a draft PO for the buyer in multiples of the purchase quantity. Open drafts reduce the proposed purchase to avoid duplicates. Only placed orders count as incoming stock.

Review the draft under **Quotes & Orders → Purchase orders**. The buyer still needs to place the order and contact the vendor. Set the purchase quantity to zero to stop automatic drafts for that item.

### Made parts

1. In **Parts**, choose the **Manufacturing owner** who should receive new production for this part. Set the **Engineering owner** independently in the same row. Both selectors use [People](COMPANY_WORKSPACE.md#ownership). Use **Columns** to show either field if hidden.
2. Use the made part’s **Inventory** link. Set **Reorder point** and a positive **Reorder quantity**. Set the quantity to zero to disable automatic release.
3. In **Parts**, open the part to review its operation sequence and **Release settings**. If the job needs tracked material, choose the material stock and amount per finished unit. Release the design and approve each operation. Draft changes do not replace instructions on an open order.
4. Record the customer's or internal order. When projected stock reaches or falls below minimum, the system releases full batches until projected stock exceeds minimum. It counts committed demand, orders, remaining material requirements, incoming purchases and existing production once. Ten pieces on hand and a request for six leave four available. With a minimum of four and batch size of four, one new job raises projected stock to eight.
5. Open **Work Orders → To Make** to see any reason for a hold. A missing manufacturing owner, unapproved revision, missing setup or shortage of configured material keeps the quantity pending. Approval and inventory changes retry pending work. **Recheck release** runs this check on demand. Each update releases up to twelve batches and leaves any excess pending.
6. The manufacturing owner receives the first operation under **Work Orders → Open**. Issue the reserved material from its bin before advancing. Each later operation follows its own assignment. The last operation adds the accepted quantity to finished stock.

A batch requires each input in one bin. An ordinary part without a material selection has no tracked material requirement. An assembly uses its BOM for the entire component list. Updating the site alone never releases existing low-stock items.

## Work order history storage

Opening Work Orders returns a summary of closed jobs. Selecting the order or its setup loads the instructions for that job. A finished order keeps the part and operation notes available at close. Cancellations and scrapped jobs follow the same storage path. The system omits setup photos, instruction photos and photo references from these records. Live part photos and signed releases remain separate. Older jobs keep their recorded operation data. The site cannot infer a missing part note from a later edit.

The inventory transaction captures the text at close, including changes from an assigned operator. Prior calendar months in UTC are eligible for compression after a successful scheduled whole-site backup. Each run processes up to 128 orders for one owner and month, with a 4 MiB input limit. Larger months continue on later runs. The private R2 prefix `work-order-history/v1/` is included in whole-site exports. Keep the D1 and R2 portions together for restore.

The Worker verifies the stored bytes by decompressing the entire volume and comparing the digest before replacing unchanged D1 entries with smaller summaries. On a failed write or failed verification the full D1 records remain available. The next run retries. A changed row stays intact. Once compacted, the ledger retains order identities, dates, outcome, assignments, actuals, stock references, lot and serial evidence, and subsequent service events. This preserves numbering, traceability and late service entries. The site checks the owner, month, digest, job and operation IDs on retrieval. If a stored volume is unavailable, recover it from a verified whole-site export before reusing those instructions.

## Sales allocations and production controls

The quantity built for a linked customer order stays with that order. Shared stock and surplus from a batch are available to the oldest open demand first. When the shop has multiple eligible lots or serial numbers, select the labels that actually leave. The order history and assembly trace show those picks. A shipped serial is no longer available for another assembly. Old shipments without saved labels cannot be reconstructed.

Before a job is released, quotes and progress account for earlier customer demand on shared components. Supply planning uses the released component quantities for tracked production and includes the automatic batch size. A customer quantity of two at two pins each needs four pins. If the automatic batch is three, plan for six. With one on hand, buy five.

A configured material requirement also applies when starting a blank work order or repeating one from history. Once work starts, the operation keeps its original name and place. You can still document the procedure. Reopening an earlier step is blocked once later work starts. Orders, receipts and inspection counts for pieces must be whole numbers.

## Build an assembly

Enable **Show inventory** and **Production management** under **Account → Website settings → Features**. Turning either off pauses stock-linked builds. Purchasing is optional.

1. Open a made-in-house assembly in **Parts**. Check the BOM and start tracking stock for each direct physical component in the unit on the BOM. Build nested assemblies first. A drive that contains two bearings uses two bearings when you make it. Installing that drive in a machine uses one drive.
2. In **Manufacturing**, add operations in build order, assign them and add any setup instructions. Choose **Create work order** and enter the number of whole assemblies. A prototype uses the current placement. A [released assembly](PART_RELEASES.md) uses its frozen component revisions, quantities and setup. Releasing the job reserves all inputs together. A shortage leaves every count unchanged.
3. Open the work order and select **Materials** to issue the pick list. Enter a lot or one serial number per piece for each component. Add a vendor or certificate reference when available. For split lots, use **Work order → Materials → Consume** once per lot with the quantity and bin. This reduces on-hand stock. Cancelling frees unused reservations and retains actual issues.
4. Advance the operations in sequence. On the final one, enter the good quantity, finished lot or serials, inspection, functional test result and any firmware version or notes. Inspection must pass for accepted pieces. A failed test blocks acceptance. Record failed checks or rework in **Traceability → Add history** before retesting. Only accepted units enter inventory.

For automatic jobs, set the manufacturing owner and reorder quantity and approve the released operations. The system uses the released BOM as the material requirement. A shortage holds the job under **Work Orders → To Make** until the required components are available.

## Trace a build or record service

Open an assembly work order or expand its row in **Open** or **Completed**, then choose **Traceability**. Search for a part, work order, lot, serial, certificate or firmware. Expand a result for the operations, people, dates, inspection results and issued components. Follow **From** to the source build or **Used in** to a later assembly. A suspect component lot includes the parent builds that used its subassemblies.

Component issues apply to the work order as a whole. If different finished units must have individually proven component lists, use a separate work order per unit. A finished serial identifies that piece when it is later installed. For opening stock or externally made subassemblies, enter the outside lot or serials. If other builds exist for that item, include a vendor or certificate reference to confirm the external source. Earlier jobs have no inferred lot history.

Use **Add history** for repairs, warranty work, rework, firmware changes, inspections and tests. Select an individual serial or all pieces. Each entry records its author and time and leaves the original build and stock movements intact.

## Plan supply across projects

Open **Inventory** on a part and choose **Back to stock → Plan supply**. Expand an item to see each project, work order, commitment and source of supply. The project filter selects items and keeps the company totals visible. Select **All demand** to include covered needs.

- Each open physical part placement contributes its quantity multiplied by its parent quantities. A completed or removed assembly closes that branch. Archived projects, tools and nonphysical items are excluded. Project demand describes the current build. Mark placements complete when their demand ends.
- Tracked assemblies use stock, incoming supply and planned or released output first. Remaining customer, commitment and project demand drives the additional batch. Each batch creates its component requirements once, including any extra pieces required by its lot size. Untracked assemblies still expand to their components in full.
- Add remaining work order inputs and any other committed demand. Enter these only for quantities additional to the project BOM. A reservation is part of its work order requirement and counts once.
- Subtract on-hand stock, outstanding purchase quantities and open production once for each source and unit. For example, two projects needing 10 pieces each with 10 in stock leave a shortage of 10. Hiding purchasing omits purchase quantities from the estimate.
- **Make** opens a work order with the suggested quantity filled in. Check the setup, quantity and holds before releasing. A changed shortage requires a fresh review. **Draft PO** opens a proposed order. Draft quantities reduce the suggested purchase to avoid duplicate drafts. Only placed orders count as incoming. Nothing is ordered or sent by opening the plan.
- Use **Add stock item** to connect an untracked project part. Check the source for an unresolved supply type or multiple historical stock records. Viewing a plan never merges balances or writes a reservation.

## Reserve and consume materials

In **Work Orders → Open**, expand a work order and select **Materials**. Use **Add material** for each stock input and enter the total quantity for this job. Existing jobs need no setup to keep running.

1. **Reserve** sets aside available stock for the job across its bins. Other jobs cannot reserve it. On hand stays the same.
2. **Consume** posts the actual use from the selected bin and reduces both on-hand and reserved quantities. A revision hold on the current step blocks consumption. **Release** makes unused material available again. Reduce the required quantity separately if demand changed.
3. Record use before finishing. Completion, cancellation or scrap releases any unused reservation. Stock already consumed remains issued. Open the stock item or work order to review its history.

**Available** is physically on hand less firm reservations. Soft allocations remain available to customers. **Projected** includes planned and incoming finished supply and subtracts remaining job and plan requirements and separate commitments. **Order shortages** covers the latter demand. **Plan supply** also includes project demand.

## Track bins

Each existing location starts with the full recorded balance. Use **Transfer stock** to move all or part of it. Choose the location when adjusting counts. Negative adjustments must leave enough stock for all reservations and cannot overdraw a bin. Transfers keep the stock total unchanged and record both resulting bin counts. Ordinary receipts and completed jobs go to the default location. A batch putaway uses its named destination.

## Place and receive orders

1. Use **Reorder** beside a stock item or open **Quotes & Orders → Orders → Purchase orders → New** to start a draft. Choose a vendor and an internal buyer from the separate Website settings lists. A purchase order can have up to 40 lines. Choose tracked items for physical stock. Use a description for a service or other untracked purchase.
2. Complete pricing and review the draft. A blank price must be filled before placement. An explicit zero is allowed. Prices use USD and each extended line rounds to cents before the total. Quantities support up to four decimal places.
3. Select **Place order** to record placement in the app. You can print or save the PO as a PDF, contact the vendor directly or use the optional vendor portal below. Only placed quantities count toward **On order**. The buyer can also record placement and delivery in **Work Orders → Engineering → Tasks**.
4. Open **Quotes & Orders → Receiving**, find the PO and select **Receive items**. Enter only the quantities that arrived. Leave other lines blank. A partial delivery increases stock by the received amounts and leaves the balance open. Receiving the last outstanding quantity completes the buyer’s task. Untracked lines never add stock.
5. If the vendor cannot deliver the balance, the owner can cancel the remainder. Earlier receipts stay in history and on-hand counts remain intact. A recorded delivery error can be offset with a documented stock adjustment. The original PO receipt remains part of the record.

## Order from Manufacturing

When a released work order reaches a ready outside operation, the system prepares a linked PO draft for its assigned buyer and saved vendor. For a one-off vendor name, record ordering and receipt manually in **General**. Review the draft in **Quotes & Orders → Purchase orders**. Open the linked operation in Manufacturing to edit its lines.

1. For an outside operation without a draft or the **Create PO** step of a [batch](MANUFACTURING_TASKS.md), choose **Create PO** or add the line to an existing manufacturing draft. Select other ready parts for the same project and vendor. Each batch gets its own line, even if the part number repeats.
2. Choose a buyer. Check the quantity, price and type of each line. Buying a physical item adds stock when received. Outside processing of your own parts is a service. A batch line always covers the full batch as a service. Use separate batches if part of the quantity might come back on a different trip.
3. Check the [shared operation specifications](MANUFACTURING_TASKS.md#check-the-print) on each line. Shared document fields preselect their saved PDFs. Internal fields stay off the PO. Choose saved PDFs and dated model copies explicitly for a vendor release. Choose **Save draft** or **Review PO → Place order**. Placement advances linked work. Sharing the reviewed order and files with the vendor is a separate action.
4. Record direct deliveries under **Quotes & Orders → Receiving**. For a batch, confirm the return in Manufacturing or **Work Orders → Open → Other shop work**. Only the batches marked returned are received. When no pickup step follows the PO, the paperwork step or the final receipt step records the service receipt. Stock changes only at a **Put into stock** step.

Cancelling a draft frees its lines for another order. Resolve outstanding batch returns before closing a placed order.

An assigned buyer can draft an order from their eligible batch tasks. The server fills in saved prices. The owner supplies any missing prices before placement. Team members see only their assigned tasks and order lines. Prices, private notes, the full inventory and other buyers’ orders are owner-only.

## Save and compare models

Open the part’s **CAD files → Saved models**. In edit mode, choose **Save model**, select a CAD file of up to 20 MB from your synced folder and confirm the revision. This leaves the original file alone. Each saved copy has a separate ID, a dated name, a timestamp and the person who saved it. Refer to the timestamp and ID when two copies have the same name.

Use **Compare saved models** to check whether two copies have identical file contents. Download both for geometry comparison in PartCheck. Even an export or metadata change can alter the bytes. If you keep the same revision after changing a file, check the previous copy and document why. For a design change, use a new revision.

**Record send** logs an earlier delivery of the exact saved copy. It can include your PartCheck status and internal notes. **RFQ and PO release history** lists when a copy became available through an invitation. The recipient may open that invitation later. Neither action sends email.

## Share a purchase order with a vendor

1. In **Quotes & Orders → Purchase orders**, open an ordered or partially received PO and select **Vendor portal**. Placing an order alone never shares it.
2. Enter the contact, email and revision label. Select saved PDFs and models from **CAD files**. The portal preserves the exact files independently of future changes in Dropbox. On a purchase order converted from an RFQ, the first release uses the approved RFQ package.
3. Use **Preview vendor view** to review the order, including prices, printed order notes and files. Keep internal notes in **Private buyer notes**. Use **Create vendor link** and copy the link or open the invitation draft in your mail app. Review the recipient before sending. The website sends no email.
4. The contact opens the link to print the PO, download drawings, confirm the promised ship date and vendor job number, post a note or request approval. After confirmation the vendor can report partial shipments by line with tracking details. The buyer still receives and inspects the goods separately. Both sides can refresh to see replies. The buyer’s order in **Work Orders → Engineering** shows follow-up status. The owner reviews and answers requests in the portal.
5. For a PO converted from an RFQ, request a revised quote before shipment to change the package. The old PO is cancelled. Its existing invitation shows a stop notice until it expires. For a direct PO, use **Issue new revision**, supply a new label, review the entire file selection and publish. Tell the vendor to reopen the link. The new revision requires fresh confirmation. The shared conversation retains past decisions with their original revision labels. Earlier file lists and stored copies remain available to the owner.

Anyone holding the invitation can use it and respond as the listed contact. Share it privately. There is one active link per PO, valid for up to 30 days. The link is available to copy on the page that created it. **Renew link** creates a replacement and disables the old link. **Revoke link**, cancelling the remaining order or receiving the final balance ends portal access. Downloaded files and Dropbox links already shared remain outside this control. Vendors can reopen the original invitation after closing or reloading the page.

The owner manages invitations and approvals. Vendor messages and approvals leave PO lines, stock and manufacturing progress unchanged. Record direct deliveries through **Receive items** and batch returns through the batch handoff. Whole-site backups cover the portal records and issued file copies.

## Consistency and recovery

The owner-scoped D1 tables are created on the first inventory change. Reads never seed quantities. One atomic database batch updates the PO, stock movements, balances, revision and command receipt. Reusing a request ID with the same input is safe after a lost response. A conflicting edit requires a refresh and review.

The shared inventory and PO ledger belongs to whole-site backups. Work order material histories, location balances and movement details use the existing ledger records. After the first reservation or transfer, use a compatible Worker for any rollback so these balances remain enforced. Restoring a single project cannot duplicate stock or purchase orders. A copy retains its Workshop links, while its custom part identities belong to the new project.
