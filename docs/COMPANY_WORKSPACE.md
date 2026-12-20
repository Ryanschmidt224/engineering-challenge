# Company workspace and responsibilities

Open **My Work → Responsibilities** or follow a person’s link in Website settings. The person filter selects whose work to review. Only the existing administrator can use the ownership screen. The signed-in account authorizes a change. Its linked team member supplies the author label. A transfer never gives anyone account access.

**My Work** keeps the selected person when switching between Tasks, Responsibilities, Questions and Change requests. Department and person remain independent filters in Tasks. Questions and Change requests each have **For me** and **Sent** views. Existing task-only accounts retain their restricted task list.

## Ownership

- People keep their permanent directory IDs through name, department and position changes. Past names remain reserved. The directory is stored in R2, including its revision for conditional writes.
- Existing projects start with their project owner. A unique name or alias resolves to the person. An unmatched owner stays visible for review. Part and operation ownership starts unassigned. Assignment to an operator or department is independent.
- Select a row to inspect its flags and activity. Open a part to see its original design and history. An operation link opens its specific setup. A released order keeps its own route and operator.
- Transfer a project on its own or explicitly include parts held by its outgoing owner. Check the affected projects for each shared part. For a bulk transfer, review every selected row, including selections made on another tab. Flags stay on the record. Completed transfers retain the former and new owner, actor, date and optional note.
- Use the **Review needed** filter for duplicate numbers and uncertain ownership. Review the source and its uses before acting. Separate numbers can be corrected in Part details. A flag is an advisory note. [Design releases and operation approvals](PART_RELEASES.md) are available on the part. Filter by **Open changes** or **Open inquiries** to find [part changes](PART_CHANGES.md). Pending owner decisions follow a transfer. Earlier decisions retain the recorded participant.

## Parts and projects

Open **Parts** to edit a design, its drawings, manufacturing setup or history. Save this link to return to the same original. **Add to → Project** creates a use of the part. **Where used** opens the selected build with its own quantity, status and revision. A project that already uses a saved revision keeps that revision when the original changes. Inventory shows stock on hand.

Use **Project settings → Project visibility → Archive project** to take a build out of active lists without retiring its parts. Choose **Archived projects** on the Projects page to restore it. The project retains its tree. Its development tests have their own visibility. An existing order keeps its operator, quantity and route. Start new work from **Parts** while a project is archived.

Removing the last original placement of a shared part leaves its engineering record editable from Parts. The archived placement stays read-only. Permanent deletion has a separate typed confirmation and can erase eligible unreleased originals. Use Archive to keep them.

## Identity and recovery

The project engine initializes the company tables on the first authorized use. `company_workspaces` gives the existing administrator a separate company ID. `company_records` indexes the verified original of each part, project or operation under a permanent record ID. `company_activity` records handoffs and flag changes. Neither a number nor a name identifies a part. A restored copy with a different project ID receives independent records even if the local item IDs match.

The index follows explicit item links and the saved Workshop product identity. A first unambiguous numbered import retains its catalog responsibility. Where independent copies make a match ambiguous, the catalog record keeps its history for review. Stock and where-used data come from the existing item directory. The responsibility ID may predate a numbered Workshop import. In that case the original responsibility ID retains its activity and the numbered part has a separate permanent part ID.

Schema 21 gives each original a permanent ID in `engine_company_parts`. An upgrade reuses a matching company record. New originals and detached recoveries receive fresh IDs. `engine_part_keys` resolves each visible source and pinned copy to one part under the same owner. It excludes staged recoveries and pending deletions. `engine_project_archives` governs group visibility independently of that identity.

Existing D1 storage coordinates and R2 object keys are unchanged. The resolver maps the public part ID to that storage, including when the old project is archived. The project engine still uses the storage revision for optimistic concurrency. An unrelated edit in the same storage can require a refresh. Older orders and stock entries resolve through exact aliases on read. Only new or changed records save the part ID. Frozen documents, quantities and historical receipts are preserved.

The active project revisions, company sequence and team directory revision guard the preview. D1 commits the event, sequence and any project owner label updates together. Reusing the same operation ID with the same request returns the current list without another change. A handoff in Responsibilities has a history entry. A legacy label edit in Project settings still changes the label directly.

Use a whole-site backup for recovery. A single-project export preserves the project owner label and engineering records. It does not transfer company authority or company history to another installation. Recovery checks compare all three tables when present. Run `node scripts/rehearse-site-backup.mjs ARCHIVE NEW_PRIVATE_DIRECTORY` before deployment. Check that protected records, objects, original and pinned identities, and downloads match. Keep the backup and extracted files private.

Schema 21 introduced company parts. [Schema 22](PART_RELEASES.md) protects released revisions. On a failed transaction the ledger stays at the old version. After it commits, use a schema-22-compatible Worker for a code rollback. Older Workers refuse newer schemas. Preserve all new writes and IDs. If a full recovery is needed, suspend writes, take a current backup, restore the verified pre-upgrade backup into isolated D1 and R2, rehearse and reconcile subsequent writes before switching bindings. Never edit the migration ledger to force an older Worker to run.

Completed project handoffs remain visible in the existing project owner field. Reverse a handoff through the ownership screen to retain its history.
