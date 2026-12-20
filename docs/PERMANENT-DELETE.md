# Restricted permanent deletion

A part can be permanently deleted when nothing outside it depends on it. History that belongs only to the part is removed with the last placement. Archive remains available to preserve the part and its history.

## Behavior

Delete remains visible beside the existing item actions, including archived views. The dialog shows “Checking…” while it checks dependencies. When blocked, it explains the connection and disables the final action as “Delete unavailable.” For a part, the dialog distinguishes removing one placement from deleting the whole part and reports how many history entries will be removed. The server checks the same dependencies again when the owner confirms.

| Area | Allowed removal | Connections that block removal |
| --- | --- | --- |
| Feature tree | A leaf placement, including its part and owned history only on the last placement | Child placements, shared archive groups, links from inventory, manufacturing batches, work orders, purchase orders, ownership activity or knowledge entries, other project entries, saved evidence outside the part, and staged references |
| Work instructions | Whole instruction with contained child steps, entries, local audit events and exclusive attached files | Any current, saved or staged connection from outside that instruction, including a shared photo |
| Instruction/development entries | Unreferenced entry metadata | Child records, linked files, source links or saved/current/staged references; normal recorded history keeps most entries referenced |
| Workshop | Empty leaf category, template or unused product | Children, fields, products, uses, attachments and current/frozen project references |
| Lessons Learned | Unused lesson | Attached photos, links including title aliases, and current/frozen project references |
| Photos, attached files and saved revisions | Delete opens a dialog with a disabled final Delete action | They remain associated with their item or immutable evidence; existing Remove/Archive actions retain their meaning |
| Projects | Typed-name deletion of an active project and its unshared originals | Archive state, library storage, links and modifications, development tests, stock and orders, Workshop, Knowledge, ownership and flag history |

Removing one of several placements preserves the part and its other placements. Deleting the last placement removes its assembly instructions, build log, revisions, renumbering and file history, single-placement archives, attachment links, prices, flags and number reservations. Project files, Workshop originals and external Dropbox objects remain available. Standalone instruction deletion continues to check the entire instruction and its attached files.

The ownership list in `project-placement-contents.js` uses exact project and item IDs. Only frozen values referenced by the root of the part’s own saved history are candidates for deletion. File snapshots remain available. A reference from another saved revision prevents deletion, including a reference to a shared frozen value. No surviving revision is rewritten.

## Implementation boundaries

Project deletion commands reuse owner/origin, project revision, atomic admission and operation replay. Conditional metadata deletion checks dependencies again in the committed statement. Workshop and Lessons Learned reuse their existing owner/origin and integer revision contracts; a retry after successful removal returns success while the target remains absent. A stale revision or newly linked item refuses deletion.

Instruction deletion uses append-only engine migration 19 for an exact-key deletion journal and reference fences. Metadata removal is atomic; file deletion is resumable through the same command receipt, and the existing nightly maintenance call retries unfinished file removals. The journal prevents old writes or restore staging from adopting deleted file keys. Whole-site backups include this journal automatically; project exports exclude operational receipts. Individual photo deletion is blocked in its dialog while associated with a parent; deleting an eligible whole instruction removes its owned photos and file bytes. No new dependency or saved-revision rewriting is introduced. Existing backups and downloads may retain older copies. Existing whole-project cleanup, deletion fences, project-number reservations, backup readers and restore fences remain intact.

## Verification

Native tests cover owner isolation, origin refusal, confirmation, stale revisions, project operation replay, shared placements, saved-reference refusal, lesson aliases, photo retention and unchanged history. Project export and independent import-copy are checked after a successful unused-step deletion. Browser tests cover confirmation/cancellation, dialog dependency checks, pending/cancel/retry behavior, tree navigation and Workshop/Lessons workflows at desktop and phone widths. Release still requires all repository, browser and Cloudflare checks to pass.
