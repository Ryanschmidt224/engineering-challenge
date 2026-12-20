# Working drafts and released parts

**Parts → Open a part → Edit page → Revisions / History → Release for manufacture** issues the saved draft. Software uses **Release revision**. Describe what changed and why. Confirm the letter shown. Building Schmidt records the signed-in administrator and time, issues that revision and opens the next draft. Save edits before opening the release form.

A new part starts at A. Existing draft letters and earlier saved checkpoints stay where they are. Opening the site, editing a draft or logging a conversation never approves an earlier record. A legacy revision checkpoint saved before the first release can advance a draft letter. Once released, only the release action advances the part. The part keeps its number. Use a different number for a new identity.

An open [formal change](PART_CHANGES.md) requires an owner decision. Accepted changes add a checklist to the release. A pending inquiry does not block release. Record outstanding actions due before manufacture before starting new work.

## What production sees

- Select **Released A** from Parts or the part header for the read-only version. Follow **Open working draft** to resume editing. **New entry → Log conversation** records a discussion or decision with its date, participants, source link, next step and the release in effect. It leaves the approval state unchanged.
- Each release captures the configuration, BOM, assembly instructions, manufacturing setup, referenced templates, drawings and files. A released subassembly keeps the child versions and quantities it used. An unreleased component is labeled **Draft**. Review those components separately. Releasing an assembly never issues a release for its children.
- Supply a separate copy of each live CAD, software or operation document. Use a ZIP for a folder. Include the actual issued version of any additional CAM or firmware files. Up to 20 additional files of 20 MB each are allowed. The site retains the supplied bytes and digest. The engineer checks that the contents match the intended model. Vendor sends and live downloads remain separate records.
- A new project use of a released original takes the issued design. An existing project use keeps its saved revision. A saved design whose details differ from the issued version cannot authorize a production order based on its letter alone.
- For older single-build setups, choose **Use work orders** before releasing. A part without a release may still be used for prototypes. New work orders and batches for released parts require **Approve instructions** on every operation of the selected release. A review can wait until the next run. The design can be issued first.
- Review the setup, instructions and tools on the release. Instruction and tooling versions advance independently when their saved content changes between issues. An explicit operation owner and the person assigned to run the operation have different roles. The administrator records each approval using their own account. Every new part revision requires new reviews. Existing orders keep their saved routes and files. A supplier order can only select PDFs from its job's release.
- Permanent deletion of released originals is blocked. Archive the project to take it out of active lists. Importing a project copy preserves read-only evidence. A new local release and reviews are required before production. Full-site recovery retains the original identities and approvals.

## Storage and recovery

Project schema 22 adds indexes and replaces the project-link validation trigger in one transaction. It leaves existing definitions, placements, letters and prior events intact. An issued revision is a part_released event with frozen values and file links. The release, file links and next draft advance in the same revision-checked command. An operation_approved event refers to one release and one operation. Each job references its original release. The service rechecks the source project when a job uses a pinned part.

Use a schema-22-compatible Worker for rollback after migration. An older Worker rejects a newer migration ledger. Preserve new writes. For full recovery, suspend writes, take a current backup and rehearse a verified restore into isolated D1 and R2 before switching bindings. Never remove migration entries to force a downgrade.
