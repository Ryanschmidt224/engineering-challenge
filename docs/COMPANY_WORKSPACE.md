# Company workspace and responsibilities

Open **Tasks → My Responsibilities** or follow a person’s link in Website settings. The person filter selects whose work to review. Only the existing administrator can use the ownership screen. The signed-in account authorizes a change. Its linked team member supplies the author label. A transfer never gives anyone account access.

## Ownership

- People keep their permanent directory IDs through name, department and position changes. Past names remain reserved. The directory is stored in R2, including its revision for conditional writes.
- Existing projects start with their project owner. A unique name or alias resolves to the person. An unmatched owner stays visible for review. Part and operation ownership starts unassigned. Assignment to an operator or department is independent.
- Select a row to inspect its flags and activity. Open a part to see its original design and history. An operation link opens its specific setup. A released order keeps its own route and operator.
- Transfer a project on its own or explicitly include parts held by its outgoing owner. Check the affected projects for each shared part. For a bulk transfer, review every selected row, including selections made on another tab. Flags stay on the record. Completed transfers retain the former and new owner, actor, date and optional note.
- Use the **Review needed** filter for duplicate numbers and uncertain ownership. Review the source and its uses before acting. Separate numbers can be corrected in Part details. A flag is an advisory note. Formal change requests, release approvals and production gates are later work.

## Data and recovery

The first administrator visit initializes three additive D1 tables. `company_workspaces` gives the existing administrator a separate company ID. `company_records` indexes the verified original of each part, project or operation under a permanent record ID. `company_activity` records handoffs and flag changes. Neither a number nor a name identifies a part. A restored copy with a different project ID receives independent records even if the local item IDs match.

The index follows explicit item links and the saved Workshop product identity. A first unambiguous numbered import retains its catalog responsibility. Where independent copies make a match ambiguous, the catalog record keeps its history for review. Stock and where-used data come from the existing item directory. Project placements, orders, files, revisions and setup data keep their existing storage keys and deletion safeguards. Moving that underlying storage away from the source project is separate work.

The active project revisions, company sequence and team directory revision guard the preview. D1 commits the event, sequence and any project owner label updates together. Reusing the same operation ID with the same request returns the current list without another change. A handoff in My Responsibilities has a history entry. A legacy label edit in Project settings still changes the label directly.

Use a whole-site backup for recovery. A single-project export preserves the project owner label and engineering records. It does not transfer company authority or company history to another installation. Recovery checks compare all three tables when present. To roll back the interface, restore the previous Worker and keep the additive tables intact. Completed project handoffs remain visible in the existing project owner field. Reverse a handoff through the ownership screen to retain its history.
