# Working drafts and released parts

**Parts → Open a part → Edit page → Revisions / History → Release for manufacture** issues the saved draft. Software uses **Release revision**. Describe what changed and why. Confirm the letter shown. Building Schmidt records the signed-in administrator and time, issues that revision and opens the next draft. Save edits before opening the release form.

A new part starts at A. Existing draft letters and earlier saved checkpoints stay where they are. Opening the site, editing a draft or logging a conversation never approves an earlier record. A legacy revision checkpoint saved before the first release can advance a draft letter. Once released, only the release action advances the part. The part keeps its number. Use a different number for a new identity.

An open [formal change](PART_CHANGES.md) requires an owner decision. Accepted changes add a checklist to the release. A pending inquiry does not block release. Complete part-wide actions before starting a run. An action assigned to one operation holds that step until the action and review are complete.

## What production sees

- Select **Released A** from Parts or the part header for the read-only version. Follow **Open working draft** to resume editing. **New entry → Log conversation** records a discussion or decision with its date, participants, source link, next step and the release in effect. It leaves the approval state unchanged.
- Each release captures the configuration, BOM, assembly instructions, manufacturing setup, referenced templates, drawings and files. A released subassembly keeps the child versions and quantities it used. An unreleased component is labeled **Draft**. Review those components separately. Releasing an assembly never issues a release for its children.
- Supply a separate copy of each live CAD, software or operation document. Use a ZIP for a folder. Include the actual issued version of any additional CAM or firmware files. Up to 20 additional files of 20 MB each are allowed. The site retains the supplied bytes and digest. The engineer checks that the contents match the intended model. Vendor sends and live downloads remain separate records.
- A new project use of a released original takes the issued design. An existing project use keeps its saved revision. A saved design whose details differ from the issued version cannot authorize a production order based on its letter alone.
- For older single-build setups, choose **Use work orders** before releasing. Parts without an issued design remain available for prototypes. Every issued design needs its own manufacturing reviews.
- A work order keeps its original design, files and route. Supplier orders can use only PDFs from the corresponding release. Use [Revision Reviews](#review-a-manufacturing-operation) to see open approvals and jobs needing a decision.
- Permanent deletion of released originals is blocked. Archive the project to take it out of active lists. Importing a project copy preserves read-only evidence. A new local release and reviews are required before production. Full-site recovery retains the original identities and approvals.

## Review a manufacturing operation

Open **My Work → Revision Reviews**. Choose a person, department or search term. Each row shows the part, operation, instruction revision and last approved part revision. Expand a row to see the intervening changes, engineering flags, setup, tooling and work waiting on this step. **Open released** takes you to the original files.

The operation owner reviews the setup. If there is no active operation owner, responsibility falls to the part owner and then the administrator. A transfer in **Responsibilities** moves open work. The owner at release and previous decisions remain in the history. The signed-in administrator records the named reviewer's decision. Selecting a person grants no new access.

| Decision | Effect |
| --- | --- |
| Not reviewed | Leave the operation open or return it to the queue. |
| Defer until manufacture | Keep the operation on hold. It returns to Open when a work order needs it. |
| Needs attention | Record what needs fixing. The operation stays open until approved. |
| Reviewed, no changes needed | Approve the existing setup on this part revision. |
| Complete and approve | Approve the setup and any revised shop instructions. |

Use **Revise instructions** on an approved operation to issue supplemental shop text independently. The original released setup stays visible. A changed supplement gets its own instruction revision. Its text carries forward when the next engineering release keeps the same setup. Fixture and tool changes have their own numbering. Existing orders retain the instructions they received. An order opened on hold takes the first approval for its pending step.

## Start a run

In **Manufacturing**, check the listed holds before opening an order. Choose **Create on hold** if all operations are waiting. Acknowledge the holds when creating a work order. For example, an approved milling operation can proceed while inspection waits for sign-off. The sequence still applies. Operators cannot skip ahead. A standalone batch follows a separate template and requires all operation approvals before it starts.

## Decide on active work

A new release sends earlier open orders and batches to **Work in production** in Revision Reviews. Select a job to see each outstanding change. A flag on a future operation holds that operation. An unscoped change, a missing or already completed target, or a batch with its own route holds the job. A new order deliberately started from an older project pin already accounts for releases in existence when it opens.

Choose **Record decision** and enter a reason. **Continue** keeps the job on its original revision and respects outstanding reviews. **Stop** pauses the job. **Rework** keeps the job paused until the rework is complete and another decision is recorded. **Scrap** closes the entire job with no finished-stock receipt. Resolve outstanding supplier lines, stock or transit first. Once a purchase order has been placed, receipts for unrelated lines can proceed independently.

## Storage and recovery

Project schema 22 adds indexes and replaces the project-link validation trigger in one transaction. It leaves existing definitions, placements, letters and prior events intact. An issued revision is a part_released event with frozen values and file links. The release, file links and next draft advance in the same revision-checked command. An operation_approved event refers to one release and one operation. Review decisions and signed instruction revisions are sequenced events. Active job decisions reside with the order or batch in the inventory ledger. This workflow adds no migration. Each job references its original release. The service rechecks the source project when a job uses a pinned part.

Use a Worker that enforces operation holds and active work decisions when rolling back with open orders. An older Worker rejects a newer migration ledger. Preserve new writes. For full recovery, suspend writes, take a current backup and rehearse a verified restore into isolated D1 and R2 before switching bindings. Never remove migration entries to force a downgrade.
