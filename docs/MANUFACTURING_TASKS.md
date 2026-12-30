# Manufacturing tasks

## Set up operation fields

1. Open **Website settings → Manufacturing templates → Operation fields**. Start with **Order material** or **Anodize**, choose another operation, or add a custom operation.
2. Choose the field names, order, types and defaults. Dropdown choices go on separate lines. Document fields use PDFs already saved on the part. The first document field identifies the drawing to verify.
3. Mark any required fields and check **Share on PO** for the values to include on the printed order and vendor portal. New custom fields start internal. Select **Save fields**.
4. On a part, open **Manufacturing → Operations** and choose **Add operation**. Search the dropdown or type a new name. Expand the operation to enter its specifications. New operations take a copy of the defaults. For earlier operations, **Apply defaults** or edit a field to adopt the current set. Changes to the library leave saved specifications intact.

**Order material** uses one column. Enter the material type and size, quantity and drawing. Choose **Yes** or **No** for **Material Certs Required?**. An unanswered question stays blank until someone makes a choice. Use **Special instructions** for any additional requirements. Earlier entries for grade and cut length remain available for review.

## Check the print

Select a saved PDF under **Drawing**. **See Drawing** replaces the field on the PO with a reference to the print. Turning it off restores the typed value. **See Drawing for all** applies to all non-document fields. For any shared references, review which PDF is selected before sharing the order.

In **Work Orders**, open the operation’s **General** tab and compare the specifications with its PDF. Check **Verified against drawing** to record who reviewed the print and when. Confirm **My name** in Website settings first. Each work order starts with a fresh check. Prior setup signatures remain visible as history. A released job keeps its issued print. For an unreleased design, a change to the available drawings requires a new check.

A missing required field or missing referenced PDF stops placement. You can still save a draft. A missing verification gives a warning during review. If the drawing or printed information changes, review and save the draft again. A placed order keeps the shared values as issued.

## Edit an operation

Open **Manufacturing** on the part and select a numbered operation. Its fields open directly below the row. Select the same row to collapse it, or select another row to switch operations. Choose **Edit to update** if the part is in view mode.

Instructions are optional. Choose **Create instructions**, enter a title and any notes, then select **Save step**. **Checklist** and **Detailed** show two views of the same steps. Use **Add step** for the next one. You can keep notes or tools in **Details** without creating instructions. Individual instruction checks stay in the browser and do not advance production.

Under **Assigned to**, type the first letters of a name or department. Select a match or use the arrow keys and Enter. Choosing a department routes work to its queue. **Done** leaves the operation without advancing its status.

Open the work order and use the **Complete** checkbox to record the current operation. An empty white box means the operation is incomplete. If the box is unavailable, expand the row to check assignments, earlier work, material requirements, vendor receipts or holds. The last operation can require a good quantity and final inspection before stock is posted. On an open work order, clear the last completion before subsequent work starts or is linked to purchasing. Closed orders keep their posted records.

The top of an open work order shows its quantity, status, revision, current operation, assignment and release date. **Part notes** follow the original part across project placements, revisions and open orders. New closed orders retain the notes recorded at close. **Work order notes** apply to the selected order as a whole. Use the work order selector to switch between open jobs for the same part.

Under **Operations**, open an operation and select **General**. Edit **Part operation notes** on the part to share instructions for that operation across open orders, including orders already issued. These notes follow the operation when it moves. They appear read-only on the order. If the operation is later removed from the part, its issued copy retains the note it had at release.

**Work order operation notes** are greyed out on the part. Enter them on an unfinished operation of a specific work order. The note appears under the operation when collapsed. The current operation’s note also appears on the part’s active order list and in **Work Orders → Open**. Notes save automatically. A reusable setup defines the sequence for future orders and has no production checkboxes.

To reorder steps, open the setup. In the numbered sequence, drag a row to its new position. On a touch screen, drag the grip beside the number. With a keyboard, focus a row and press **Alt + ↑** or **Alt + ↓**. The sequence saves automatically.

To remove the selected step, choose **General → Delete operation** and confirm **Delete**. Started operations and linked work have protections against reordering and deletion. A released work order keeps its original sequence.

Choose **Time & cost** for setup, machine and labor times or outside pricing. On a work order, actual minutes and cost save automatically in that tab. **Website settings → Manufacturing display** controls which fields appear first on General at each screen width. Other General fields appear under **More fields**.

## Assign work

1. Open **Account → Website settings**. Manage your team under **In-house people** and saved vendors under **Outside vendors (OSV)**. Use **My name** to set your identity.
2. In **General**, select **In house** or **OSV** under Source. For OSV, start typing the vendor name and select a suggestion. To keep a unique name on just this operation, press Enter or leave the field. **Save as vendor** adds a reusable entry.
3. In **Assigned to**, choose a person or a department. A department puts the step in its queue until a person takes responsibility. For OSV work the internal assignee handles ordering and receiving. For unassigned work choose **Unassigned** in the assignment filter under **Work Orders → Open**.
4. A ready outside operation with a saved vendor and buyer can generate a [linked PO draft](INVENTORY.md#order-from-manufacturing). Review the draft before placement. For a one-off vendor, record **Mark ordered** and **Mark received** in General. These actions do not contact the vendor.
5. In **Work Orders → Open**, use **Assigned to** to view assignments. Selecting a status on a part opens the queue filtered to that part.

The assigned buyer sees [purchase orders](INVENTORY.md#place-and-receive-orders) in **Work Orders → Engineering → Tasks**. The owner can record direct deliveries in **Orders → Receiving**. For a batch, follow the return and putaway steps in Manufacturing.

## Create and find a work order

With **Production management** enabled, open a made-in-house part and select **Create work order** at the top of the page. You can also select **Create work order from part** inside Manufacturing. Check the revision and quantity, then select **Release work order**. This works in view mode. By default **From part instructions** uses the part’s saved setup. Each order keeps its revision and review holds. Opening or cancelling the form creates no work.

For an in-house prototype in pieces with inventory turned off, **Build 1** releases a standard work order for one piece. It is available for an eligible standalone setup with no active order, assembly, managed release or parent variant. Existing single builds can be finished or converted once their linked work allows it. New setups use work orders. If an older tab tries to start a single build, reload the part and use **Build 1** or **Create work order**. The rejected request leaves the part and its production history unchanged.

In **Work Orders → Open**, **Assigned to** starts with the person linked to your sign-in. The queue includes their current operations and unclaimed work in their departments. Choose **Everyone** to include all people, department queues and unassigned jobs. You can also select a specific person or department. A direct job link always reveals that job.

In **Parts**, select the open work order count under the part name or in Preview. **Columns → Open work orders** adds a sortable count. The link opens jobs for that exact part across all assignees, including jobs without stock tracking. Select **Show all parts** to clear the part filter.

Select the **work order number** to open that job. The order checks current assignments and revision holds while it loads the part. Back saves pending notes and returns you to the queue. If saving fails, your notes stay open for review. The **part number** opens the reusable part. Expand the row to preview job details or use **Release settings** to review replenishment. Use **Status** in the queue or order summary to choose **Assigned**, **Acknowledged** or **In progress**. To change the current operator, choose a person or department. Reassigning returns the status to **Assigned**, shown in red. The selection saves immediately. Assignment locks when that step starts or a purchase order takes over. The release fixes the order quantity and revision. Status follows progress, material, vendor receipts and any revision holds.

Use **Other shop work** for earlier tasks and batches. Operators can open the assigned operation and instructions from their personal list or browse [Departments](DEPARTMENTS.md).

## Plan a build

Choose the reason when preparing a work order. It stays with the job, along with priority, dates and customer references. Saving a process back to the part leaves job commitments on the job.

- **Customer order** links to an open order for this stock item. The promised date comes from that order. A shop target can be earlier. Edit the promised date on the customer order to update linked open work. Set a date on an older undated order before linking it.
- **Build to stock** produces a fixed additional quantity. A target date is optional. A later sale can use the available pieces or be covered by an open build. Check the coverage displayed on the job before starting another batch.
- **Internal use** identifies a prototype, tooling or another internal purpose. Enter a target and a hard due date. These builds can consume inventory and never add finished units to sellable stock. To issue an existing part for internal use, use an internal order instead.

**Plan work order** keeps a tracked build in the planning queue. There is no shop task yet. Review allocations, shortages and the schedule under **Work Orders**. Releasing the plan rechecks stock, instructions and revision, reserves its inputs and creates a numbered job. If the saved requirements changed, review the plan before starting work. Cancelling a plan frees its allocation. An earlier target is a planning signal. A due date is a commitment.

## Estimate a ready date

Use **Quote lead time** on a saved manufacturing setup, on the Work Orders page, or when entering a customer order. Enter the *additional* quantity to quote. The customer form uses the quantity already entered. On an existing plan or job choose **What’s holding this up?** to use its remaining work instead. Reopen the estimate to refresh stock and saved settings.

1. Read the amount ready now and the amount still needed. The calculation uses available finished stock first and honors earlier commitments. It counts placed receipts and open work, skips completed steps and keeps issued material out of the shopping list.
2. Compare **Standard**, **Priority 2**, **Priority 1** and **Filler**. The highlighted path explains the limiting input or operation. Expand other branches to compare quantities, dates and processing times. **What depends on this?** separates open requirements from potential uses in assemblies.
3. Use **Time & cost** to set queue days for in-house operations or turnaround days for outside services. In-house processing adds one setup plus the longer of machine or labor minutes per piece, rounded up to eight-hour workdays. Operations run in sequence. Parallel inputs can overlap, then each subassembly and the final assembly take their own operation time.
4. Confirm fees and dates with the shop or supplier. A priority override on one operation takes precedence. Heat treat starts with 15 standard workdays, 9 at Priority 2 and 3 at Priority 1. A missing rush option uses standard timing and is identified in the breakdown. Unknown fees need confirmation. Filler needs an explicit capacity estimate. An overdue or undated receipt requires review.

Dates use weekdays from today. Holidays, shipping, machine contention and unrecorded queue changes require a human check. A quote reads saved data. Comparing priorities never reserves stock, edits work or places an order. Change the actual job or operation separately to authorize a different priority.

## Develop instructions on a work order

1. For an in-house prototype, select **Create work order** and choose **Start blank** to build a process from scratch. If the part has no setup, choose **Start blank work order**. Enter the first operation and order quantity, then release the job.
2. Expand the operation and select **Instructions**. Add setups, steps, tools, fixtures or documents as needed. Only operations that have yet to start and have no linked purchasing can be changed. Edits save to this job.
3. Choose **Save to manufacturing instructions** above the operations. Expand **Compare instructions** to see a change, select the steps to keep and check the proposed sequence. Removals, optional assignment or vendor changes and any new time estimate require a separate selection. If the project has changed, all choices start unchecked.
4. Choose **Save selected changes** to update future orders. The current part keeps its estimates, routing, notes and other defaults unless specifically changed. A labor estimate uses the recorded minutes less the part’s setup minutes, divided by the order quantity in pieces. Select this only when the recorded time represents total labor including setup.
5. If you finish a job with modified instructions, choose **Complete work order** to keep the process on that job only or **Complete and update part instructions** to apply the checked changes. Completion posts first. If updating instructions fails, the finished quantity has already been recorded and should never be posted again.

## Reuse production history

Open **Manufacturing → Production history** on a part or **Work Orders → Completed** and choose the order number. The summary shows recorded results. A partial time or cost means that at least one operation lacks an actual value.

- **Restore manufacturing instructions** compares the historical process with the current part. Select the operations to restore. Historical records omit photos. Matching steps keep the photos already on the part.
- **Create work order from history** starts another run for the same part, placement and draft revision. Review the quantity and choose **Release work order**. It reuses the preceding sequence, setups and instructions. Matching operations use current part assignments and estimates. The new job gets its own number, progress, notes and actuals. The saved part setup and historical job are unchanged.

These actions are for eligible prototypes. Released designs, pinned copies and held work follow the usual revision and review process. Assemblies use their current parts list for new orders. Cancelled or scrapped work stays in history for reference.

## Review engineering work

Under **Work Orders → Engineering → Inbox**, search questions, change requests and revision reviews together. Choosing an inbox type keeps the person and search in place. Use the linked action for the specific question, change or operation. A release approval and a decision on existing work remain separate decisions.

## Set up a reusable process

1. Open **Website settings → Manufacturing templates**. Choose **New template**, **Use anodize starter** or **Copy template**. The starter provides sample shelf names. Assign your own people, vendor and final stock bin.
2. Name the steps, choose the action for each one and add instructions. Use the insert, remove and move controls or drag a row to rearrange it. Preview the handoffs and wait for autosave. Archiving a template removes it from the new batch list.
3. Open a made-in-house part’s **Manufacturing → Batches** tab or expand a ready operation and choose **Start batch from template**. Check quantity, lot, vendor, assignments and locations. A batch keeps its own copy of the steps. Later template edits apply to future batches. You can adjust pending assignments and destinations in the batch.
4. Complete the current step to hand work to the next person. Record actual locations at each move. Trips have a departure and an arrival. When the vendor calls, record **Vendor says ready**. The return can send paperwork to purchasing while the parts stay on the return shelf. Confirm the destination bin to put parts in stock once.

Each batch supports one PO step and one stock posting. Multiple batches may share a [purchase order](INVENTORY.md#order-from-manufacturing) and make different return trips. A vendor is separate from the internal person responsible for following up.

The dashboard refreshes on focus, on demand and every 30 seconds while visible. **New** flags ready work. **Mark as read** applies to the current filtered list. Read markers are local to the signed-in account in this browser. No email, text or push notifications are sent.

## Give a person access

Choose **Invite** beside their name. Share the one-time link privately. It expires in 24 hours and the recipient sets a password. Creating another link invalidates the previous link and any current login for that person. A person can sign in again at `/tasks.html`. A task account sees and advances only its own assigned operations. It has no access to owner tools, costs, project files or other people's queues. A vendor cannot have a task account.

Revoke access to invalidate existing sessions. Archiving a person also revokes access. Restoring the name does not restore credentials. Activated email addresses remain reserved to that person, which prevents reusing an address to claim someone else's history. The owner can complete work on another person's behalf and the event shows the owner’s selected name.

## Correct a handoff

For an unlinked operation the owner can undo the most recent step for a part. If another step has already started, undo that one first. Reopen a completed outside operation to return to Received. Undo receipt to return to Ordered. Undo order to unlock the assignment. Reversing an order here has no effect on a real purchase. Costs and instructions remain editable during the job.

## Data and recovery

- A manufacturing plan belongs to the shared part definition. Active placements contribute their nested BOM quantities to one queue. Archived branches, pending imports, projects being deleted and purchased standalone items do not produce manufacturing tasks.
- Completion advances only the operation sequence. Existing build records, placement statuses and project-owner labels remain independent. Explicitly starting a batch gives it an independent sequence. A linked operation follows that batch. A production record alone does not start a new sequence.
- Each plan retains names and stable directory IDs. Older name-only assignments match current or former directory names. Adding an existing name can therefore make its prior work visible in the corresponding queue. Review assignments before inviting a person.
- The server recomputes eligibility, checks the loaded project revision and saves status with the plan in a guarded D1 command. Retrying the same operation ID cannot advance twice. A stale browser reloads the current queue before the user tries again. The project editor cannot overwrite task progress.
- A project export includes its operation history and assignments. Reusable templates, batch records, purchase orders and stock belong to whole-site recovery. A restored copy has a separate queue. Directory, invitation and account records reside separately in private R2 storage and require whole-site recovery. Project imports cannot create accounts. Credentials and invitation tokens stay out of project records.
- Existing sites need no schema change or public registration. Reading a queue does not create directory records or change plans. Only the project workspace initializes the project schema.
