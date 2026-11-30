# Restricted permanent deletion

The owner chose restricted Delete for unused items, with Archive retained for referenced items. This supersedes the earlier request to erase individual items from saved revisions. Implementation tests use disposable fixtures. Removal of a named owner instruction is a separate explicit action.

## Behavior

Delete remains visible beside the existing item actions, including archived-item views. The entry action opens normally; the dialog checks dependencies and keeps its final Delete button disabled while checking or blocked, explaining: “Cannot delete because other items or saved revisions use this item. Archive it instead.” Blocked final actions read “Delete unavailable” with a circle/slash icon and neutral gray styling. Pending checks read “Checking…”, and successful checks restore the specific red Delete action. Photo and revision controls explain their specific saved connection. The server enforces the same restriction; a preview is not authorization.

| Area | Allowed removal | Connections that block removal |
| --- | --- | --- |
| Feature tree | Selected leaf placement; its definition only after the last unused placement | Children, archive groups, saved references; last-placement definitions with instructions, records, media, linked files or history |
| Work instructions | Whole instruction with contained child steps, entries, local audit events and exclusive attached files | Any current, saved or staged connection from outside that instruction, including a shared photo |
| Instruction/development entries | Unreferenced entry metadata | Child records, linked files, source links or saved/current/staged references; normal recorded history keeps most entries referenced |
| Workshop | Empty leaf category, template or unused product | Children, fields, products, uses, attachments and current/frozen project references |
| Lessons Learned | Unused lesson | Attached photos, links including title aliases, and current/frozen project references |
| Photos, attached files and saved revisions | Delete opens a dialog with a disabled final Delete action | They remain associated with their item or immutable evidence; existing Remove/Archive actions retain their meaning |
| Projects | Existing full-project permanent deletion | Existing typed-name, receipt, cleanup and retry behavior is unchanged |

Removing one of several placements preserves the underlying part and its other placements. An independent imported Workshop copy remains unchanged. Instruction deletion includes its owned subtree and attachments; feature-tree deletion remains restricted to leaf placements. Current or saved references block removal; saved history and frozen hashes stay unchanged. External Dropbox objects are never deleted.

## Implementation boundaries

Project deletion commands reuse owner/origin, project revision, atomic admission and operation replay. Conditional metadata deletion checks dependencies again in the committed statement. Workshop and Lessons Learned reuse their existing owner/origin and integer revision contracts; a retry after successful removal returns success while the target remains absent. A stale revision or newly linked item refuses deletion.

Instruction deletion uses append-only engine migration 19 for an exact-key deletion journal and reference fences. Metadata removal is atomic; file deletion is resumable through the same command receipt, and the existing nightly maintenance call retries unfinished file removals. The journal prevents old writes or restore staging from adopting deleted file keys. Whole-site backups include this journal automatically; project exports exclude operational receipts. Individual photo deletion is blocked in its dialog while associated with a parent; deleting an eligible whole instruction removes its owned photos and file bytes. No new dependency or saved-revision rewriting is introduced. Existing backups and downloads may retain older copies. Existing whole-project cleanup, deletion fences, project-number reservations, backup readers and restore fences remain intact.

## Verification

Native tests cover owner isolation, origin refusal, confirmation, stale revisions, project operation replay, shared placements, saved-reference refusal, lesson aliases, photo retention and unchanged history. Project export and independent import-copy are checked after a successful unused-step deletion. Browser tests cover confirmation/cancellation, dialog dependency checks, pending/cancel/retry behavior, tree navigation and Workshop/Lessons workflows at desktop and phone widths. Release still requires all repository, browser and Cloudflare checks to pass.
